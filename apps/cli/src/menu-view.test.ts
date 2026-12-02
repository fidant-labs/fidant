import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recipient } from "@fidant/transfer/sender-state";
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
  assert.match(text, /^ {2}From\s+none$/m);
  assert.match(text, /Anna/);
  assert.match(text, /\+ Add recipient/);
  assert.match(text, /Start sending/);
});

test("the From row shows the sender's name, and its line while typing", () => {
  const menu = initialMenu([], false, { from: "Anna" });
  assert.match(render({ menu, file, style: plain }).join("\n"), /^ {2}From\s+Anna$/m);
  const selected = render({ menu: { ...menu, cursor: 1 }, file, style: plain }).join("\n");
  assert.match(selected, /^› From\s+Anna$/m);
  const typing = render({
    menu: { ...menu, cursor: 1, editing: "Ann", field: "from" },
    file,
    style: plain,
  }).join("\n");
  assert.match(typing, /From: Ann .*Enter saves, Esc cancels, up to 100 characters/);
  assert.match(typing, /\+ Add recipient/);
});

test("sending shows the sender's name, fixed", () => {
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0, from: "Anna" };
  const text = render({ menu, file, sender: { recipients: [] }, style: plain }).join("\n");
  assert.match(text, /From\s+Anna/);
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

test("the relay fallback reads as such", () => {
  const menu = { phase: "sending" as const, relay: true, names: [], cursor: 0 };
  const text = (fields: Partial<Recipient>) =>
    render({ menu, file, sender: { recipients: [recipient("Anna", fields)] }, style: plain }).join(
      "\n",
    );
  assert.match(text({ status: "connecting" }), /Anna\s+connecting…/);
  assert.match(text({ status: "connecting", turn: false, stalled: true }), /the relay is down/);
  assert.match(text({ status: "waiting", relay: true }), /connect through the relay/);
  assert.match(
    text({ status: "connecting", turn: true, relay: true }),
    /connecting through the relay…/,
  );
  assert.match(text({ status: "waiting", relay: true, noConnect: true }), /couldn't connect/);
});

test("a failed recipient reads in the command's words, not the page's", async () => {
  const sst = await import("@fidant/transfer/sender-state");
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const errors = [
    sst.INTERRUPTED,
    sst.CHECKSUM_MISMATCH,
    sst.TOO_SMALL_FOR_TEXT,
    sst.CHECK_DIFFERS,
    sst.CHECK_LIMIT,
    sst.CHECK_EXPIRED,
    sst.SENDER_OUTDATED,
    sst.RECIPIENT_OUTDATED,
  ] as const;
  for (const error of errors) {
    const sender = { recipients: [recipient("Anna", { status: "failed", error })] };
    const text = render({ menu, file, sender, style: plain }).join("\n");
    assert.doesNotMatch(text, /This page|this page|The recipient's page runs/);
    assert.doesNotMatch(text, /Anna\s+failed$/m, error);
    assert.ok(!text.includes(error), error);
  }
  const outdated = {
    recipients: [recipient("Anna", { status: "failed", error: sst.SENDER_OUTDATED })],
  };
  assert.match(
    render({ menu, file, sender: outdated, style: plain }).join("\n"),
    /this command is older/,
  );
});

test("a recipient back to waiting after an error says why, with or without a relay grant", async () => {
  const sst = await import("@fidant/transfer/sender-state");
  const menu = { phase: "sending" as const, relay: true, names: [], cursor: 0 };
  const text = (fields: Partial<Recipient>) =>
    render({ menu, file, sender: { recipients: [recipient("Anna", fields)] }, style: plain }).join(
      "\n",
    );
  const dropped =
    /the connection ended while the file was on its way; waiting for them to try again/;
  assert.match(text({ status: "waiting", relay: true, error: sst.INTERRUPTED }), dropped);
  assert.match(text({ status: "waiting", error: sst.INTERRUPTED }), dropped);
  assert.doesNotMatch(
    text({ status: "waiting", relay: true, error: sst.INTERRUPTED }),
    /through the relay/,
  );
  assert.match(
    text({ status: "waiting", error: sst.CHECK_DIFFERS }),
    /safety numbers didn't match.*waiting for them to try again/,
  );
  assert.match(text({ status: "waiting" }), /Anna\s+waiting for them to open the link/);
});

test("names, notices and messages reach the terminal without control or format characters", () => {
  const evil = "a\x1b]52;c;cHduZWQ=\x07b‮c\x9bd";
  const setup = render({
    menu: { ...initialMenu([evil], false), notice: `Copied ${evil}'s link.` },
    file: { name: `${evil}.txt`, size: 1 },
    style: plain,
    messages: [`${evil}: the connection closed.`],
  });
  const sending = render({
    menu: { phase: "sending", relay: false, names: [], cursor: 0, from: evil },
    file,
    style: plain,
    sender: { recipients: [recipient(evil, {})] },
  });
  for (const line of [...setup, ...sending]) {
    assert.doesNotMatch(line, /[\p{Cc}\p{Cf}]/u, JSON.stringify(line));
  }
  assert.ok(setup.some((line) => line.includes("a?]52;c;cHduZWQ=?b?c?d.txt")));
  assert.ok(sending.some((line) => line.includes("a?]52;c;cHduZWQ=?b?c?d")));
});
