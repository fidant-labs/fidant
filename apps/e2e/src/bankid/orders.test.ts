import assert from "node:assert/strict";
import { test } from "node:test";
import { type ApiError, createOrders, type Kind, qrCode } from "./orders.ts";
import { createPki, testIdentities } from "./pki.ts";
import { verifyCompletion } from "./verify.ts";

const pki = await createPki();
const base64 = (text: string) => Buffer.from(text).toString("base64");
const from = { endUserIp: "192.0.2.1" };
const text = { ...from, userVisibleData: base64("Hej") };
const [first, second] = testIdentities.map(({ personalNumber }) => personalNumber);

/** Orders on a clock that moves only when the test says so. */
function setup(auto = false) {
  let time = Date.now();
  const orders = createOrders(pki, { auto, now: () => time });
  return {
    ...orders,
    wait: (seconds: number) => {
      time += seconds * 1000;
    },
    /** `failed userCancel`, `pending userSign` or `complete undefined`. */
    status: (orderRef: string) => {
      const { status, hintCode } = orders.collect({ orderRef }) as Record<string, unknown>;
      return `${status} ${hintCode}`;
    },
  };
}

const refuses = (errorCode: string, details: RegExp) => (error: ApiError) =>
  error.status === 400 && error.errorCode === errorCode && details.test(error.message);
const gone = refuses("invalidParameters", /^No such order$/);

test("BankID's published QR codes", () => {
  // developers.bankid.com, "QR code generation", Example.
  const secret = "d28db9a7-4cde-429e-a983-359be676944c"; // gitleaks:allow
  assert.deepEqual(
    ["0", "1", "2"].map((time) => qrCode(secret, time)),
    [
      "dc69358e712458a66a7525beef148ae8526b1c71610eff2c16cdffb4cdac9bf8",
      "949d559bf23403952a94d103e67743126381eda00f0b3cbddbf7c96b1adcbce2",
      "a9e5ec59cb4eee4ef4117150abc58fad7a85439a6a96ccbecc3668b41795b3f3",
    ],
  );
});

test("an order is scanned, approved and collected once", () => {
  const { start, app, status, collect, wait } = setup();
  const order = start("sign", { ...text, returnRisk: true });
  assert.equal(status(order.orderRef), "pending outstandingTransaction");

  wait(5);
  const code = (time: number, secret: string = order.qrStartSecret) =>
    `bankid.${order.qrStartToken}.${time}.${qrCode(secret, String(time))}`;
  assert.throws(() => app.scan(code(2)), refuses("invalidParameters", /too old/));
  assert.throws(() => app.scan(code(6)), refuses("invalidParameters", /too old/));
  assert.throws(() => app.scan(code(5, "x")), refuses("invalidParameters", /no pending order/));
  assert.throws(() => app.scan(code(5).replace(".5.", ".4.")), /no pending order/);
  assert.equal(status(order.orderRef), "pending outstandingTransaction");
  app.scan(code(3));
  assert.equal(status(order.orderRef), "pending userSign");

  app.approve(order.orderRef, second);
  const { completionData } = collect({ orderRef: order.orderRef }) as {
    completionData: Record<"signature" | "ocspResponse" | "bankIdIssueDate", string> & {
      user: object;
      device: object;
    };
  };
  verifyCompletion(completionData, pki.root.toString());
  assert.deepEqual(completionData.user, {
    personalNumber: second,
    name: "Björn Testlund",
    givenName: "Björn",
    surname: "Testlund",
  });
  assert.partialDeepStrictEqual(completionData, {
    device: { ipAddress: "192.0.2.1" },
    risk: "low",
  });
  assert.deepEqual(Object.keys(completionData.device), ["ipAddress", "uhi"]);
  assert.match(completionData.bankIdIssueDate, /^\d{4}-\d\d-\d\dZ$/);
  assert.throws(() => status(order.orderRef), gone);

  const { orderRef } = start("auth", from);
  app.approve(orderRef, first);
  const plain = collect({ orderRef }) as { completionData: object };
  const keys = ["user", "device", "bankIdIssueDate", "signature", "ocspResponse"];
  assert.deepEqual(Object.keys(plain.completionData), keys);
  assert.deepEqual(Object.keys(completionData), [...keys, "risk"]);
});

test("a cancel by the user and one by the relying party differ", () => {
  const { start, app, cancel, status } = setup();
  const [byUser, byParty] = [start("auth", from), start("auth", from)];
  app.cancel(byUser.orderRef);
  assert.deepEqual(cancel({ orderRef: byParty.orderRef }), {});
  assert.throws(() => cancel({ orderRef: byParty.orderRef }), gone);
  assert.equal(status(byUser.orderRef), "failed userCancel");
  assert.equal(status(byParty.orderRef), "failed cancelled");
  assert.throws(() => status(byUser.orderRef), gone);
});

test("an order nobody opens fails after 30 s and is gone after 3 min 10 s", () => {
  const { start, app, status, wait } = setup();
  const [collected, last, late] = [start("auth", from), start("auth", from), start("auth", from)];
  wait(29);
  assert.equal(app.list().length, 3);
  wait(1);
  assert.equal(app.list().length, 0);
  assert.throws(() => app.approve(collected.orderRef, first), gone);
  assert.equal(status(collected.orderRef), "failed startFailed");
  wait(160);
  assert.equal(status(last.orderRef), "failed startFailed");
  wait(1);
  assert.throws(() => status(late.orderRef), gone);
});

test("an order opened but not finished expires", () => {
  const { start, app, status, wait } = setup();
  const [collected, last, late] = [start("auth", from), start("auth", from), start("auth", from)];
  wait(20);
  for (const { orderRef } of [collected, last, late]) {
    app.open(orderRef);
  }
  wait(179);
  assert.equal(status(collected.orderRef), "pending userSign");
  wait(1);
  assert.equal(status(collected.orderRef), "failed expiredTransaction");
  wait(300);
  assert.equal(status(last.orderRef), "failed expiredTransaction");
  wait(1);
  assert.throws(() => status(late.orderRef), gone);
});

test("a completed order can be collected for 3 minutes", () => {
  const { start, app, status, wait } = setup();
  const [collected, late] = [start("auth", from), start("auth", from)];
  app.approve(collected.orderRef, first);
  app.approve(late.orderRef, first);
  wait(180);
  assert.equal(status(collected.orderRef), "complete undefined");
  wait(1);
  assert.throws(() => status(late.orderRef), gone);
});

test("a second order for the same person ends both", () => {
  const { start, app, status } = setup();
  const requirement = { personalNumber: first };
  const running = start("auth", { ...from, requirement });
  const other = start("auth", { ...from, requirement: { personalNumber: second } });
  assert.throws(
    () => start("sign", { ...text, requirement }),
    refuses("alreadyInProgress", /in progress/),
  );
  assert.equal(status(running.orderRef), "failed cancelled");
  assert.equal(app.list().length, 1);
  assert.equal(status(other.orderRef), "pending outstandingTransaction");
  start("sign", { ...text, requirement });
});

test("only the person an order asks for can approve it", () => {
  const { start, app, status } = setup();
  const { orderRef } = start("auth", { ...from, requirement: { personalNumber: second } });
  assert.deepEqual(
    app.list()[0]?.holders.map((holder) => holder.personalNumber),
    [second],
  );
  assert.throws(() => app.approve(orderRef, first), /doesn't take that identity/);
  app.approve(orderRef, second);
  assert.equal(status(orderRef), "complete undefined");
});

test("auto mode completes an order as the person it asks for, else the first", () => {
  const { start, collect, status } = setup(true);
  const user = (requirement: object) => {
    const { orderRef } = start("auth", { ...from, requirement });
    return (collect({ orderRef }) as { completionData: { user: { personalNumber: string } } })
      .completionData.user.personalNumber;
  };
  assert.equal(user({}), first);
  assert.equal(user({ personalNumber: second }), second);
  const nobody = start("auth", { ...from, requirement: { personalNumber: "189001019802" } });
  assert.equal(status(nobody.orderRef), "pending outstandingTransaction");
});

test("requests BankID or the simulator refuses", () => {
  const { start, collect, app } = setup();
  const long = (length: number) => "AAAA".repeat(length / 4);
  const cases: [Kind, object, RegExp][] = [
    ["auth", [], /The body must be a JSON object/],
    ["auth", {}, /endUserIp/],
    ["auth", { endUserIp: "localhost" }, /endUserIp/],
    ["sign", from, /userVisibleData is required/],
    ["sign", { ...from, userVisibleData: "" }, /userVisibleData/],
    ["sign", { ...from, userVisibleData: long(40_004) }, /40000/],
    ["auth", { ...from, userVisibleData: long(1504) }, /1500/],
    ["sign", { ...text, userNonVisibleData: long(200_004) }, /200000/],
    ["auth", { ...from, userNonVisibleData: long(1504) }, /1500/],
    ["sign", { ...from, userVisibleData: "SGVq\n" }, /base64/],
    ["sign", { ...from, userVisibleData: "</usrVisibleData>" }, /base64/],
    ["sign", { ...text, userNonVisibleData: "SGV" }, /base64/],
    ["sign", { ...from, userVisibleData: Buffer.from([0xff]).toString("base64") }, /characters/],
    ["sign", { ...from, userVisibleData: base64("a\0") }, /characters/],
    ["sign", { ...from, userVisibleData: base64("\u0085") }, /characters/],
    ["sign", { ...from, userVisibleData: base64("😀") }, /characters/],
    ["sign", { ...text, userVisibleDataFormat: "html" }, /userVisibleDataFormat/],
    ["auth", { ...from, returnRisk: "yes" }, /returnRisk/],
    ["auth", { ...from, returnUrl: "" }, /returnUrl/],
    ["auth", { ...from, web: {} }, /web must have a member/],
    ["auth", { ...from, web: { userAgent: "x" }, app: { deviceOS: "x" } }, /not both/],
    ["auth", { ...from, web: { referringDomain: "https://localhost" } }, /referringDomain/],
    ["auth", { ...from, requirement: { personalNumber: "2000" } }, /12 digits/],
    ["auth", { ...from, app: { appIdentifier: "x" } }, /appIdentifier must be a string of 2/],
    ["auth", { ...from, web: null }, /web must be/],
    ["auth", { ...from, requirement: null }, /requirement must be/],
    ["auth", { ...from, requirement: [] }, /requirement must be/],
    ["auth", { ...from, callInitiator: "user" }, /simulator.* callInitiator/],
    ...["stepUp", "mrtd", "cardReader", "certificatePolicies", "pinCode", "risk"].map(
      (name): [Kind, object, RegExp] => [
        "auth",
        { ...from, requirement: { [name]: true } },
        new RegExp(`simulator.* requirement\\.${name}`),
      ],
    ),
  ];
  for (const [kind, body, details] of cases) {
    assert.throws(
      () => start(kind, body as Record<string, unknown>),
      refuses("invalidParameters", details),
      JSON.stringify(body).slice(0, 80),
    );
  }
  assert.equal(app.list().length, 0);
  assert.throws(() => collect({ orderRef: 1 }), gone);
  assert.throws(() => collect({ orderRef: "x", more: 1 }), /more/);

  start("sign", {
    endUserIp: "2001:db8::1",
    userVisibleData: base64("Hej\r\n\tåäö \uffef".padEnd(100)),
    userNonVisibleData: long(200_000),
    userVisibleDataFormat: "simpleMarkdownV1",
    returnUrl: "https://localhost:8443/#nonce=1",
    web: { referringDomain: "fidant.se", userAgent: "Mozilla/5.0" },
  });
  start("auth", { ...from, userVisibleData: base64("a".repeat(1125)) });
});
