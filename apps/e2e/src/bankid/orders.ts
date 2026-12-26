import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { type Holder, mark, type Pki } from "./pki.ts";
import { signOrder } from "./signature.ts";

const seconds = 1000;
const minutes = 60 * seconds;
/** An order nobody has opened after this fails, and can be collected until `unopenedMs`. */
const startMs = 30 * seconds;
const unopenedMs = 3 * minutes + 10 * seconds;
const collectCompleteMs = 3 * minutes;
const collectFailedMs = 5 * minutes;
/** BankID documents neither of these two. */
const signMs = 3 * minutes;
const qrAgeSeconds = 2;

/** An answer of the API other than 200, with BankID's `errorCode`. */
export class ApiError extends Error {
  readonly status: number;
  readonly errorCode: string;
  constructor(status: number, errorCode: string, details: string) {
    super(details);
    this.status = status;
    this.errorCode = errorCode;
  }
}
const invalid = (details: string) => new ApiError(400, "invalidParameters", details);

export type Kind = "auth" | "sign";
type Fields = Record<string, unknown>;

interface Request {
  kind: Kind;
  endUserIp: string;
  visible?: string | undefined;
  hidden?: string | undefined;
  markdown: boolean;
  risk: boolean;
  personalNumber?: string | undefined;
}

type State =
  | { status: "pending"; openedAt?: number }
  | { status: "failed"; hintCode: string; until: number }
  | { status: "complete"; completionData: object; until: number };

interface Order extends Request {
  orderRef: string;
  autoStartToken: string;
  qrStartToken: string;
  qrStartSecret: string;
  createdAt: number;
  state: State;
}

export type Orders = ReturnType<typeof createOrders>;

/**
 * BankID's orders, in memory. Time passes only when an order is looked at. With `auto`, an order
 * completes when it is collected, as the person it asks for or else the first identity.
 */
export function createOrders(pki: Pki, { auto = false, now = Date.now } = {}) {
  const orders = new Map<string, Order>();

  const fail = (order: Order, hintCode: string, at = now(), forMs = collectFailedMs) => {
    order.state = { status: "failed", hintCode, until: at + forMs };
  };

  const settle = () => {
    for (const order of orders.values()) {
      if (order.state.status === "pending") {
        const { openedAt } = order.state;
        if (openedAt === undefined && now() >= order.createdAt + startMs) {
          fail(order, "startFailed", order.createdAt, unopenedMs);
        } else if (openedAt !== undefined && now() >= openedAt + signMs) {
          fail(order, "expiredTransaction", openedAt + signMs);
        }
      }
      if (order.state.status !== "pending" && now() > order.state.until) {
        orders.delete(order.orderRef);
      }
    }
  };

  const find = (orderRef: unknown): Order => {
    settle();
    const order = typeof orderRef === "string" ? orders.get(orderRef) : undefined;
    if (!order) {
      throw invalid("No such order");
    }
    return order;
  };
  const findPending = (orderRef: unknown): Order => {
    const order = find(orderRef);
    if (order.state.status !== "pending") {
      throw invalid("No such order");
    }
    return order;
  };
  const pending = () => {
    settle();
    return [...orders.values()].filter((order) => order.state.status === "pending");
  };
  const open = (order: Order) => {
    if (order.state.status === "pending") {
      order.state.openedAt ??= now();
    }
  };

  /** Who can approve the order: the person it asks for, if it asks for one. */
  const holdersFor = ({ personalNumber }: Request): Holder[] =>
    pki.holders.filter((h) => personalNumber === undefined || h.personalNumber === personalNumber);

  const complete = (order: Order, holder: Holder) => {
    const signature = signOrder(order, holder, pki);
    const { personalNumber, givenName, surname, uhi, cert } = holder;
    const completionData = {
      user: { personalNumber, name: `${givenName} ${surname}`, givenName, surname },
      device: { ipAddress: order.endUserIp, uhi },
      bankIdIssueDate: `${new Date(cert.validFrom).toISOString().slice(0, 10)}Z`,
      signature,
      ocspResponse: pki.ocspResponse(holder, signature).toString("base64"),
      ...(order.risk ? { risk: "low" } : {}),
    };
    order.state = { status: "complete", completionData, until: now() + collectCompleteMs };
  };

  return {
    start(kind: Kind, body: unknown) {
      const request = parseRequest(kind, body);
      const { personalNumber } = request;
      const running = pending().find(
        (order) => personalNumber !== undefined && order.personalNumber === personalNumber,
      );
      if (running) {
        fail(running, "cancelled");
        throw new ApiError(400, "alreadyInProgress", "Order already in progress for pno");
      }
      const tokens = {
        orderRef: randomUUID(),
        autoStartToken: randomUUID(),
        qrStartToken: randomUUID(),
        qrStartSecret: randomUUID(),
      };
      orders.set(tokens.orderRef, {
        ...request,
        ...tokens,
        createdAt: now(),
        state: { status: "pending" },
      });
      return tokens;
    },

    collect(body: unknown) {
      const order = find(only(body, ["orderRef"]).orderRef);
      const { orderRef } = order;
      const holder = holdersFor(order)[0];
      if (auto && holder && order.state.status === "pending") {
        complete(order, holder);
      }
      const { state } = order;
      if (state.status === "pending") {
        const hintCode = state.openedAt === undefined ? "outstandingTransaction" : "userSign";
        return { orderRef, status: state.status, hintCode };
      }
      orders.delete(orderRef);
      return state.status === "failed"
        ? { orderRef, status: state.status, hintCode: state.hintCode }
        : { orderRef, status: state.status, completionData: state.completionData };
    },

    /** The relying party's cancel. */
    cancel(body: unknown) {
      fail(findPending(only(body, ["orderRef"]).orderRef), "cancelled");
      return {};
    },

    /** What the BankID app does, for the page and for tests. */
    app: {
      list: () =>
        pending().map((order) => ({
          orderRef: order.orderRef,
          kind: order.kind,
          text: order.visible && Buffer.from(order.visible, "base64").toString(),
          opened: order.state.status === "pending" && order.state.openedAt !== undefined,
          holders: holdersFor(order),
        })),
      open: (orderRef: unknown) => open(findPending(orderRef)),
      scan(qr: string) {
        const [, token, time = "", code] =
          /^bankid\.([^.]+)\.(\d+)\.([0-9a-f]{64})$/.exec(qr) ?? [];
        const order = pending().find(({ qrStartToken }) => qrStartToken === token);
        if (!order || code !== qrCode(order.qrStartSecret, time)) {
          throw invalid("That QR code belongs to no pending order.");
        }
        const age = Math.floor((now() - order.createdAt) / seconds) - Number(time);
        if (age < 0 || age > qrAgeSeconds) {
          throw invalid("That QR code is too old, or from the future.");
        }
        open(order);
      },
      approve(orderRef: unknown, personalNumber: unknown) {
        const order = findPending(orderRef);
        const holder = holdersFor(order).find((h) => h.personalNumber === personalNumber);
        if (!holder) {
          throw invalid("The order doesn't take that identity.");
        }
        complete(order, holder);
      },
      cancel: (orderRef: unknown) => fail(findPending(orderRef), "userCancel"),
    },
  };
}

/** The last part of a QR code: `bankid.<qrStartToken>.<seconds>.<this>`. */
export const qrCode = (qrStartSecret: string, time: string) =>
  createHmac("sha256", qrStartSecret).update(time).digest("hex");

/** Refuses fields the simulator doesn't know, so none is ignored in silence. */
function only(value: unknown, known: string[], prefix = ""): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid(`${prefix.slice(0, -1) || "The body"} must be a JSON object.`);
  }
  const extra = Object.keys(value).find((key) => !known.includes(key));
  if (extra !== undefined) {
    throw invalid(`The ${mark} does not support ${prefix}${extra}.`);
  }
  return value as Fields;
}

const maxLength = {
  auth: { visible: 1500, hidden: 1500 },
  sign: { visible: 40_000, hidden: 200_000 },
};
const domain = /^[0-9a-z.-]+$/;
/** The shortest and longest value of each. */
const deviceFields: Record<"web" | "app", Record<string, [number, number]>> = {
  web: { deviceIdentifier: [1, 64], referringDomain: [3, 253], userAgent: [1, 512] },
  app: {
    appIdentifier: [2, 256],
    deviceIdentifier: [1, 64],
    deviceModelName: [1, 128],
    deviceOS: [1, 128],
  },
};

function parseRequest(kind: Kind, value: unknown): Request {
  const body = only(value, [
    ...["endUserIp", "requirement", "returnRisk", "returnUrl", "userNonVisibleData"],
    ...["userVisibleData", "userVisibleDataFormat", "web", "app"],
  ]);
  const { endUserIp, returnRisk, userVisibleDataFormat: format } = body;
  if (typeof endUserIp !== "string" || !isIP(endUserIp)) {
    throw invalid("endUserIp must be an IP address.");
  }
  if (returnRisk !== undefined && typeof returnRisk !== "boolean") {
    throw invalid("returnRisk must be a boolean.");
  }
  if (format !== undefined && format !== "plaintext" && format !== "simpleMarkdownV1") {
    throw invalid("userVisibleDataFormat must be plaintext or simpleMarkdownV1.");
  }
  text(body, "returnUrl", 512);
  if (body.web !== undefined && body.app !== undefined) {
    throw invalid("Send web or app, not both.");
  }
  for (const [name, fields] of Object.entries(deviceFields)) {
    if (body[name] !== undefined) {
      const device = only(body[name], Object.keys(fields), `${name}.`);
      const given = Object.entries(fields).filter(([key, [min, max]]) =>
        text(device, key, max, min),
      );
      if (given.length === 0) {
        throw invalid(`${name} must have a member.`);
      }
      if (typeof device.referringDomain === "string" && !domain.test(device.referringDomain)) {
        throw invalid("web.referringDomain must be a domain name, without scheme or port.");
      }
    }
  }
  const requirement = only(
    body.requirement === undefined ? {} : body.requirement,
    ["personalNumber"],
    "requirement.",
  );
  const personalNumber = text(requirement, "personalNumber", 12);
  if (personalNumber !== undefined && !/^\d{12}$/.test(personalNumber)) {
    throw invalid("requirement.personalNumber must be 12 digits.");
  }
  const visible = base64(body, "userVisibleData", maxLength[kind].visible);
  if (kind === "sign" && visible === undefined) {
    throw invalid("userVisibleData is required.");
  }
  if (visible !== undefined && !displayable(visible)) {
    throw invalid("userVisibleData holds bytes or characters BankID doesn't show.");
  }
  return {
    kind,
    endUserIp,
    visible,
    hidden: base64(body, "userNonVisibleData", maxLength[kind].hidden),
    markdown: format === "simpleMarkdownV1",
    risk: returnRisk === true,
    personalNumber,
  };
}

function text(from: Fields, name: string, max: number, min = 1): string | undefined {
  const value = from[name];
  if (value === undefined) {
    return;
  }
  if (typeof value !== "string" || value.length < min || value.length > max) {
    throw invalid(`${name} must be a string of ${min} to ${max} characters.`);
  }
  return value;
}

/** The signature holds this text as it came, so anything but strict base64 is refused. */
function base64(from: Fields, name: string, max: number): string | undefined {
  const value = text(from, name, max);
  if (value !== undefined && Buffer.from(value, "base64").toString("base64") !== value) {
    throw invalid(`${name} must be base64.`);
  }
  return value;
}

/** BankID's "Encoding and valid characters": UTF-8, U+0020-007E, U+00A0-FFEF, tab, LF and CR. */
function displayable(value: string): boolean {
  try {
    const shown = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      Buffer.from(value, "base64"),
    );
    return /^[\t\n\r\u0020-\u007e\u00a0-\uffef]*$/u.test(shown);
  } catch {
    return false;
  }
}
