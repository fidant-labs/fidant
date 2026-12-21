import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserContext, Page, Request, Response, WebSocket } from "@playwright/test";
import { isStackHost } from "./hosts.ts";
import type { ShapeRule } from "./leaks/shape.ts";
import {
  type BlockedRecord,
  type Headers,
  type ObservationRecord,
  type RequestBody,
  stripFragment,
} from "./observations.ts";

const now = () => new Date().toISOString();

/**
 * One actor's records, in the order they were added, which the leak check scans and `write()`
 * saves as `<actor>.jsonl`. A record may be a promise, such as a browser record whose headers are
 * still being looked up, and `records()` awaits them all.
 */
export class RecordLog {
  readonly actor: string;
  /** Requests and sockets that were aborted because they left the stack, in order. */
  readonly blocked: BlockedRecord[] = [];
  /** The browser context the records come from, if they come from one. */
  context: BrowserContext | undefined;
  /**
   * When set, the leak check also checks this log's signaling frames against the protocol
   * (`shapeViolations`), and a violation fails the test even under `expectLeaks()`.
   */
  readonly shape: ShapeRule | undefined;
  #records: Promise<ObservationRecord>[] = [];

  constructor(actor: string, shape?: ShapeRule) {
    this.actor = actor;
    this.shape = shape;
  }

  add(record: ObservationRecord | Promise<ObservationRecord>): void {
    this.#records.push(Promise.resolve(record));
  }

  /** Every record so far, once its headers are resolved. */
  records(): Promise<ObservationRecord[]> {
    return Promise.all(this.#records);
  }

  /**
   * Writes the records as JSON lines to `<dir>/<actor>.jsonl`, with an emailed link's fragment
   * redacted (`redactEmailedFragment`). The leak checks read the records in memory, unredacted.
   */
  async write(dir: string): Promise<void> {
    const records = await this.records();
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${this.actor}.jsonl`), recordLines(records));
  }
}

/**
 * Records one browser context's traffic and blocks every host outside the stack. Its signaling
 * frames get the shape check, with every message type the server accepts.
 * Records keep event order. Header lookups are async, so each record is a promise that
 * `write()` awaits before anything is written.
 */
export class Recorder extends RecordLog {
  #stackOrigins: readonly string[];
  #loopback: readonly string[];

  /**
   * `loopback` lists origins of servers the test itself runs on this machine for the sender's
   * own browser, such as the CLI's file handoff (decision 0040). The list may grow
   * after `attach()`. Their requests go through, and their responses are marked `local`.
   */
  constructor(actor: string, stackOrigins: readonly string[], loopback: readonly string[] = []) {
    super(actor, {});
    this.#stackOrigins = stackOrigins;
    this.#loopback = loopback;
  }

  /** Attaches the listeners and routes. Call it before the context opens any page. */
  async attach(context: BrowserContext): Promise<void> {
    this.context = context;
    context.on("request", (request) => this.add(requestRecord(request, context)));
    context.on("response", (response) =>
      this.add(responseRecord(response, this.#isLoopback(response.url()))),
    );
    context.on("requestfailed", (request) =>
      this.add({
        type: "requestfailed",
        time: now(),
        url: stripFragment(request.url()),
        failure: request.failure()?.errorText ?? "unknown",
      }),
    );
    context.on("console", (message) =>
      this.add({
        type: "console",
        time: now(),
        url: stripFragment(message.page()?.url() ?? ""),
        text: message.text(),
      }),
    );
    for (const page of context.pages()) {
      this.#watchPage(page);
    }
    context.on("page", (page) => this.#watchPage(page));

    await context.route("**/*", async (route) => {
      const url = route.request().url();
      if (isStackHost(url, this.#stackOrigins) || this.#isLoopback(url)) {
        return route.continue();
      }
      this.#block(url, "http");
      return route.abort("blockedbyclient");
    });
    await context.routeWebSocket(/.*/, (ws) => {
      const url = ws.url();
      if (isStackHost(url, this.#stackOrigins)) {
        // Without handlers, Playwright forwards every message both ways. The page still opens a
        // real socket, so the page's `websocket` event records the frames.
        ws.connectToServer();
        return;
      }
      this.#block(url, "websocket");
      return ws.close({ code: 1008, reason: "Blocked: outside the local stack" });
    });
  }

  #isLoopback(url: string): boolean {
    return URL.canParse(url) && this.#loopback.includes(new URL(url).origin);
  }

  #block(url: string, kind: BlockedRecord["kind"]): void {
    const record: BlockedRecord = { type: "blocked", time: now(), url: stripFragment(url), kind };
    this.blocked.push(record);
    this.add(record);
  }

  #watchPage(page: Page): void {
    page.on("websocket", (ws) => this.#watchSocket(ws));
  }

  #watchSocket(ws: WebSocket): void {
    const url = stripFragment(ws.url());
    this.add({ type: "websocket-open", time: now(), url });
    ws.on("framesent", ({ payload }) => this.add(frameRecord("frame-sent", url, payload)));
    ws.on("framereceived", ({ payload }) => this.add(frameRecord("frame-received", url, payload)));
    ws.on("close", () => this.add({ type: "websocket-close", time: now(), url }));
  }
}

async function requestRecord(
  request: Request,
  context: BrowserContext,
): Promise<ObservationRecord> {
  const time = now();
  const body = request.postDataBuffer();
  const method = request.method();
  const jar = context.cookies(request.url()).catch(() => []);
  const headers = withCookies(await headersOf(request.allHeaders(), request.headers()), await jar);
  return {
    type: "request",
    time,
    method,
    url: stripFragment(request.url()),
    headers,
    ...requestBody(method, headers, body),
  };
}

/** Methods whose requests carry no body. */
const bodiless = new Set(["GET", "HEAD"]);

/** Body fields: base64 when exposed; bodyMissing when a body may be hidden from the scan (see README "What is scanned"). */
export function requestBody(method: string, headers: Headers, body: Buffer | null): RequestBody {
  if (body && body.length > 0) {
    const text = body.toString("base64");
    const multipart =
      headers["content-type"]?.toLowerCase().startsWith("multipart/form-data") ||
      body.toString("latin1").toLowerCase().includes("content-disposition: form-data");
    return multipart ? { body: text, bodyMissing: true } : { body: text };
  }
  const upper = method.toUpperCase();
  const preflight = upper === "OPTIONS" && "access-control-request-method" in headers;
  if (bodiless.has(upper) || preflight || headers["content-length"] === "0") {
    return {};
  }
  return { bodyMissing: true };
}

/** WebKit's `allHeaders()` omits the Cookie header, so the context's jar for the URL fills it in. */
export function withCookies(headers: Headers, cookies: { name: string; value: string }[]): Headers {
  if (headers.cookie || cookies.length === 0) {
    return headers;
  }
  return { ...headers, cookie: cookies.map(({ name, value }) => `${name}=${value}`).join("; ") };
}

async function responseRecord(response: Response, local: boolean): Promise<ObservationRecord> {
  const time = now();
  return {
    type: "response",
    time,
    url: stripFragment(response.url()),
    status: response.status(),
    headers: await headersOf(response.allHeaders(), response.headers()),
    ...(local ? { local: true as const } : {}),
  };
}

/** All headers, or the provisional ones if the browser no longer has the full set. */
export async function headersOf(all: Promise<Headers>, provisional: Headers): Promise<Headers> {
  try {
    return await all;
  } catch {
    return provisional;
  }
}

/**
 * The fields that make up an emailed link's fragment, `e.<mark>.<secret>`. In `@fidant/protocol`
 * only the messages that carry that fragment (`email`, `gate`, `send-code` and `code`) have them.
 */
const fragmentFields = ["mark", "secret"] as const;
export const redacted = "[redacted]";

/**
 * The record as CI may upload it: a signaling frame whose message has a `mark` or a `secret` gets
 * them replaced by `redacted`, since `observations/` is public once uploaded and the two make up an
 * emailed link's fragment. Every other record is returned as it is.
 */
export function redactEmailedFragment(record: ObservationRecord): ObservationRecord {
  if ((record.type !== "frame-sent" && record.type !== "frame-received") || record.base64) {
    return record;
  }
  let message: unknown;
  try {
    message = JSON.parse(record.payload);
  } catch {
    return record;
  }
  if (
    typeof message !== "object" ||
    message === null ||
    Array.isArray(message) ||
    !fragmentFields.some((field) => field in message)
  ) {
    return record;
  }
  const copy: Record<string, unknown> = { ...message };
  for (const field of fragmentFields) {
    if (field in copy) {
      copy[field] = redacted;
    }
  }
  return { ...record, payload: JSON.stringify(copy) };
}

/** The records as the JSON lines `write()` saves, each redacted by `redactEmailedFragment`. */
export function recordLines(records: readonly ObservationRecord[]): string {
  return records.map((record) => `${JSON.stringify(redactEmailedFragment(record))}\n`).join("");
}

/** A websocket frame as a record. Binary payloads are stored as base64. */
export function frameRecord(
  type: "frame-sent" | "frame-received",
  url: string,
  payload: string | Buffer,
): ObservationRecord {
  return typeof payload === "string"
    ? { type, time: now(), url, payload }
    : { type, time: now(), url, payload: payload.toString("base64"), base64: true };
}

/**
 * A WebSocket control frame as a record: a ping's or pong's application data as base64, or a
 * close frame's reason as text with its status code, if it carried one.
 */
export function controlRecord(
  type: "control-sent" | "control-received",
  url: string,
  frame:
    | { opcode: "ping" | "pong"; data: Buffer }
    | { opcode: "close"; code?: number; reason: string },
): ObservationRecord {
  if (frame.opcode === "close") {
    return {
      type,
      time: now(),
      url,
      opcode: "close",
      ...(frame.code === undefined ? {} : { code: frame.code }),
      payload: frame.reason,
    };
  }
  return {
    type,
    time: now(),
    url,
    opcode: frame.opcode,
    payload: frame.data.toString("base64"),
    base64: true,
  };
}
