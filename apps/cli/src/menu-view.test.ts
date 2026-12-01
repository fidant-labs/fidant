import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recipient } from "../../web/src/lib/sender-state.ts";
import { initialMenu } from "./menu-state.ts";
import { formatBytes, plain, render } from "./menu-view.ts";

const file = { name: "dump.sql", size: 2_000_000 };

function recipient(name: string, fields: Partial<Recipient>): Recipient {
  return {
    name,
    linkId: `id-${name}`,
    secret: "s",
    url: `https://fidant.test/r/id-${name}#secret-${name}`,
    status: "waiting",
    bytesSent: 0,
    ...fields,
  };
}

test("formats sizes", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2_100_000_000), "2.1 GB");
  assert.equal(formatBytes(41_000_000), "41 MB");
});

test("setup shows the relay choice, the recipients and the start button", () => {
  const text = render({ menu: initialMenu(["Anna"], true), file, style: plain }).join("\n");
  assert.match(text, /dump\.sql\s+2\.0 MB/);
  assert.match(text, /› Relay\s+\(•\) Use our relay if needed/);
  assert.match(text, /Anna/);
  assert.match(text, /\+ Add recipient/);
  assert.match(text, /Start sending/);
});

test("sending shows each recipient's state and never a link unless asked", () => {
  const sender = {
    recipients: [
      recipient("Anna", { status: "receiving", bytesSent: 1_000_000, path: "direct" }),
      recipient("Erik", { status: "delivered", bytesSent: 2_000_000, path: "relay" }),
      recipient("Build box", {}),
    ],
  };
  const menu = { phase: "sending" as const, relay: true, names: [], cursor: 0 };
  const speeds = new Map([["id-Anna", 41_000_000]]);
  const text = render({ menu, file, sender, speeds, style: plain }).join("\n");
  assert.match(text, /Anna\s+█{10}░{10} 50%\s+41 MB\/s\s+\(direct\)/);
  assert.match(text, /Erik\s+delivered ✓ \(relayed\)/);
  assert.match(text, /Build box\s+waiting for them to open the link/);
  assert.match(text, /1 of 3 delivered/);
  assert.doesNotMatch(text, /secret-/);

  const shown = render({ menu: { ...menu, shown: "id-Erik" }, file, sender, style: plain });
  assert.ok(shown.some((line) => line.includes("#secret-Erik")));
  assert.ok(!shown.some((line) => line.includes("#secret-Anna")));
});

test("a stalled recipient with the relay off says why", () => {
  const sender = { recipients: [recipient("Anna", { status: "connecting", stalled: true })] };
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  assert.match(
    render({ menu, file, sender, style: plain }).join("\n"),
    /no direct route, and the relay is off/,
  );
});
