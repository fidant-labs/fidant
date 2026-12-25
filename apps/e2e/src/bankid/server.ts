import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { ApiError, createOrders, type Fields, type Orders } from "./orders.ts";
import { createPki } from "./pki.ts";

const apiPath = "/rp/v6.0";
const maxBodyBytes = 300_000;

export interface Simulator {
  /** The page that stands in for the BankID app. */
  url: string;
  /** What a relying party calls in place of https://appapi2.bankid.com/rp/v6.0. */
  apiUrl: string;
  /** The only root its signatures verify against. */
  rootPem: string;
  stop(): Promise<void>;
}

/** Starts the simulator on loopback only. It logs nothing: orders hold text and personal numbers. */
export async function startSimulator(
  options: { port?: number; auto?: boolean } = {},
): Promise<Simulator> {
  const pki = await createPki();
  const orders = createOrders(pki, options);
  const server = createServer((req, res) => {
    answer(orders, req, res).catch((error: unknown) => {
      const known = error instanceof ApiError;
      const { status, errorCode } = known ? error : { status: 500, errorCode: "internalError" };
      const details = error instanceof Error ? error.message : String(error);
      if (req.url?.startsWith(apiPath)) {
        json(res, status, { errorCode, details });
      } else {
        html(res, status, `<p role="alert">${escapeHtml(details)}</p><p><a href="/">Back</a></p>`);
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    apiUrl: url + apiPath,
    rootPem: pki.root.toString(),
    stop: async () => {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}

async function answer(orders: Orders, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = req.url ?? "/";
  const call = {
    [`${apiPath}/auth`]: (body: Fields) => orders.start("auth", body),
    [`${apiPath}/sign`]: (body: Fields) => orders.start("sign", body),
    [`${apiPath}/collect`]: orders.collect,
    [`${apiPath}/cancel`]: orders.cancel,
  }[path];
  if (call) {
    requirePost(req);
    if (req.headers["content-type"]?.toLowerCase() !== "application/json") {
      const details = "Content-Type must be application/json, without a charset.";
      throw new ApiError(415, "unsupportedMediaType", details);
    }
    json(res, 200, call(parseJson(await readBody(req))));
    return;
  }

  if (path === "/" && req.method === "GET") {
    const pending = orders.app.list();
    // Reloads itself only while empty, so a reload never takes a choice someone is making.
    html(res, 200, listPage(pending), pending.length === 0 ? { refresh: "2" } : {});
    return;
  }
  const act = {
    "/scan": (form: URLSearchParams) => orders.app.scan(form.get("qr") ?? ""),
    "/open": (form: URLSearchParams) => orders.app.open(form.get("orderRef")),
    "/approve": (form: URLSearchParams) =>
      orders.app.approve(form.get("orderRef"), form.get("personalNumber")),
    "/cancel": (form: URLSearchParams) => orders.app.cancel(form.get("orderRef")),
  }[path];
  if (!act) {
    throw new ApiError(404, "notFound", "No such path.");
  }
  requirePost(req);
  act(new URLSearchParams(await readBody(req)));
  res.writeHead(303, { location: "/" }).end();
}

function requirePost(req: IncomingMessage): void {
  if (req.method !== "POST") {
    throw new ApiError(405, "methodNotAllowed", "Only POST is allowed.");
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= maxBodyBytes) {
      chunks.push(chunk);
    }
  }
  // Only now: leaving the loop early closes the connection before the answer is sent.
  if (size > maxBodyBytes) {
    throw new ApiError(400, "invalidParameters", "The body is too large.");
  }
  return Buffer.concat(chunks).toString();
}

function parseJson(body: string): Fields {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {}
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ApiError(400, "invalidParameters", "The body must be a JSON object.");
  }
  return value as Fields;
}

function json(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

function html(res: ServerResponse, status: number, main: string, headers = {}): void {
  res
    .writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
      "cache-control": "no-store",
      ...headers,
    })
    .end(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>BankID simulator, not BankID</title>
<style>
body { font: 1rem/1.5 system-ui, sans-serif; max-width: 40rem; margin: 0 auto; padding: 1rem; }
header { background: #ffd84d; color: #000; padding: 0.5rem 1rem; }
section { border: 1px solid #767676; margin: 1rem 0; padding: 0 1rem 1rem; }
pre { background: #f2f2f2; color: #000; padding: 0.5rem; white-space: pre-wrap; overflow-wrap: anywhere; }
form { display: inline-block; margin: 0.25rem 0.5rem 0.25rem 0; }
button, select { font: inherit; min-height: 2.5rem; }
</style>
</head>
<body>
<header><strong>This is Fidant's simulator, not BankID.</strong> The people are invented, and nothing approved here proves who anyone is.</header>
<main>
<h1>Pending orders</h1>
${main}
</main>
</body>
</html>`);
}

function listPage(pending: ReturnType<Orders["app"]["list"]>): string {
  if (pending.length === 0) {
    return "<p>None. This page looks again every 2 seconds.</p>";
  }
  return pending
    .map(({ orderRef, kind, text, opened, holders }, i) => {
      const button = (action: string, label: string, fields = "") =>
        `<form method="post" action="/${action}"><input type="hidden" name="orderRef" value="${orderRef}">` +
        `${fields}<button aria-describedby="order-${i}">${label}</button></form>`;
      const people = holders.map(
        ({ personalNumber, givenName, surname }) =>
          `<option value="${personalNumber}">${givenName} ${surname}, ${personalNumber}</option>`,
      );
      const choice = `<label>As <select name="personalNumber">${people.join("")}</select></label> `;
      return (
        `<section><h2 id="order-${i}">${i + 1}. ${kind === "auth" ? "Identify" : "Sign"}</h2>` +
        (text === undefined ? "<p>No text.</p>" : `<pre>\n${escapeHtml(text)}</pre>`) +
        (opened ? "<p>Opened.</p>" : button("open", "Open")) +
        (people.length > 0
          ? button("approve", "Approve", choice)
          : "<p>It asks for a person who has no BankID here.</p>") +
        `${button("cancel", "Cancel")}</section>`
      );
    })
    .concat('<p><a href="/">Look for new orders</a></p>')
    .join("\n");
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
