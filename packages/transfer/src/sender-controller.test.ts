import assert from "node:assert/strict";
import { test } from "node:test";
import { createSenderController } from "./sender-controller.ts";
import { fakes } from "./sender-fakes.ts";

const options = (f: ReturnType<typeof fakes>) => ({
  signaling: f.seams.connect({ url: "wss://fidant.test/signal" }),
  origin: "https://fidant.test",
  text: false,
  payload: () => undefined,
  relay: "refused" as const,
  asks: false,
  createPeer: f.seams.createPeer,
  rtc: f.seams.rtc,
});

test("a capability the controller doesn't implement yet throws", () => {
  const f = fakes();
  assert.throws(() => createSenderController({ ...options(f), capabilities: ["check"] }));
});

test("it hosts an added link once the socket opens", async () => {
  const f = fakes();
  const controller = createSenderController({ ...options(f), capabilities: [] });
  const linkId = controller.add("Ada");
  f.open();
  assert.deepEqual(f.sent.at(-1), { t: "host", links: [linkId], turn: false });
  await controller.close();
  assert.equal(f.closes(), 1);
});
