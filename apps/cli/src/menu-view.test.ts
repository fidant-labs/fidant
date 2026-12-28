import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recipient } from "@fidant/transfer/sender-state";
import { upgradeHow } from "./install.ts";
import { initialMenu } from "./menu-state.ts";
import { ansi, plain, recipientStatus, render } from "./menu-view.ts";

const file = { name: "dump.sql", size: 2_000_000 };
const upgrade = upgradeHow("brew");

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

test("setup shows the relay choice, the recipients and the start button", () => {
  const text = render({ menu: initialMenu(["Anna"], true), file, style: plain, upgrade }).join(
    "\n",
  );
  assert.match(text, /dump\.sql\s+2\.0 MB/);
  assert.match(text, /› Relay\s+\(•\) Use our relay if needed/);
  assert.match(text, /^ {2}From\s+none$/m);
  assert.match(text, /Anna/);
  assert.match(text, /\+ Add recipient/);
  assert.match(text, /Start sending/);
});

test("setup with the relay unticked says the menu asks per link", () => {
  const text = render({ menu: initialMenu(["Anna"], false), file, style: plain, upgrade }).join(
    "\n",
  );
  assert.match(text, /› Relay\s+\( \) Ask when a link can't connect directly/);
});

test("the From row shows the sender's name, and its line while typing", () => {
  const menu = initialMenu([], false, { from: "Anna" });
  assert.match(render({ menu, file, style: plain, upgrade }).join("\n"), /^ {2}From\s+Anna$/m);
  const selected = render({ menu: { ...menu, cursor: 1 }, file, style: plain, upgrade }).join("\n");
  assert.match(selected, /^› From\s+Anna$/m);
  const typing = render({
    menu: { ...menu, cursor: 1, editing: "Ann", field: "from" },
    file,
    style: plain,
    upgrade,
  }).join("\n");
  assert.match(typing, /From: Ann .*Enter saves, Esc cancels, up to 100 characters/);
  assert.match(typing, /\+ Add recipient/);
});

test("sending shows the sender's name, fixed", () => {
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0, from: "Anna" };
  const text = render({ menu, file, sender: { recipients: [] }, style: plain, upgrade }).join("\n");
  assert.match(text, /From\s+Anna/);
});

test("sending shows each recipient's state and never a link unless asked", () => {
  const sender = {
    recipients: [
      recipient("Anna", { status: "receiving", bytesSent: 1_000_000, path: "direct" }),
      recipient("Erik", { status: "delivered", bytesSent: 2_000_000, path: "relay" }),
      recipient("Build box", {}),
      recipient("Bo", { status: "delivered", path: "stun" }),
      recipient("Cy", { status: "delivered", path: "direct", unsure: true }),
    ],
  };
  const menu = { phase: "sending" as const, relay: true, names: [], cursor: 0 };
  const speeds = new Map([["id-Anna", 41_000_000]]);
  const text = render({ menu, file, sender, speeds, style: plain, upgrade }).join("\n");
  assert.match(text, /Anna\s+█{10}░{10} 50%\s+41 MB\/s\s+\(direct\)/);
  assert.match(text, /Erik\s+delivered ✓ \(relayed\)/);
  assert.match(text, /Build box\s+waiting for them to open the link/);
  assert.match(text, /Bo\s+delivered ✓ straight to their device, not through our relay$/m);
  assert.match(text, /Cy\s+delivered ✓ \(direct\)$/m);
  assert.match(text, /3 of 5 delivered/);
  assert.doesNotMatch(text, /secret-/);

  const shown = render({
    menu: { ...menu, shown: "id-Erik" },
    file,
    sender,
    style: plain,
    upgrade,
  });
  assert.ok(shown.some((line) => line.includes("#secret-Erik")));
  assert.ok(!shown.some((line) => line.includes("#secret-Anna")));
});

test("a stalled recipient with the relay off says why", () => {
  const sender = { recipients: [recipient("Anna", { status: "connecting", stalled: true })] };
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  assert.match(
    render({ menu, file, sender, style: plain, upgrade }).join("\n"),
    /no direct route, and our relay isn't available/,
  );
});

test("a link that asks for our relay says so, and only its row and the footer name the key", () => {
  const anna = recipient("Anna", { status: "waiting", ask: "attempt-1" });
  const sender = { recipients: [anna, recipient("Erik", { status: "waiting" })] };
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const lines = render({ menu, file, sender, style: plain, upgrade });
  assert.ok(lines.some((line) => /^› Anna\s+no direct route · r allows our relay$/.test(line)));
  assert.ok(lines.some((line) => /^ {2}Erik\s+waiting for them to open the link$/.test(line)));
  assert.ok(
    lines.includes(
      "  ↑↓ move · c copy link · v view link · r allow relay · a/+ add · d remove · q quit",
    ),
  );
  assert.ok(lines.includes("  Our relay: asked per link"));
  // The status alone, as a summary would use it, names no key.
  assert.equal(
    recipientStatus(anna, file.size, undefined, plain, false, "file", upgrade),
    "no direct route",
  );
});

test("a checking row shows its safety number with y and n, and the summary never does", () => {
  const anna = recipient("Anna", { status: "checking", check: true });
  const erik = recipient("Erik", { status: "checking", check: true });
  const sender = { recipients: [anna, erik] };
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const checks = new Map([
    ["id-Anna", { number: "482 913", said: false }],
    ["id-Erik", { number: "105 227", said: true }],
  ]);
  const lines = render({ menu, file, sender, style: plain, upgrade, check: true, checks });
  assert.ok(lines.includes("  Safety number on every link"));
  assert.ok(
    lines.some((line) => /^› Anna\s+safety number 482 913 · y matches · n differs$/.test(line)),
  );
  // After y, the number goes and the row waits for the recipient.
  assert.ok(lines.some((line) => /^ {2}Erik\s+waiting for them to confirm$/.test(line)));
  assert.ok(
    lines.includes(
      "  ↑↓ move · c copy link · v view link · y/n safety number · a/+ add · d remove · q quit",
    ),
  );
  // Answered everywhere, or a row no longer checking: no y/n, and a stale number never shows.
  const answered = new Map([["id-Anna", { number: "482 913", said: true }]]);
  const quiet = render({ menu, file, sender, style: plain, upgrade, checks: answered }).join("\n");
  assert.doesNotMatch(quiet, /y\/n|Safety number on every link/);
  const waiting = { recipients: [{ ...anna, status: "waiting" as const }] };
  const stale = render({ menu, file, sender: waiting, style: plain, upgrade, checks }).join("\n");
  assert.doesNotMatch(stale, /482|y\/n/);
  assert.equal(
    recipientStatus(anna, file.size, undefined, plain, false, "file", upgrade),
    "checking…",
  );
});

test("no row asks: the footer names no r", () => {
  const sender = { recipients: [recipient("Anna", { status: "waiting" })] };
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const text = render({ menu, file, sender, style: plain, upgrade }).join("\n");
  assert.doesNotMatch(text, /\br allow/);
});

test("once allowed, the link waits for them to connect through the relay", () => {
  const sender = { recipients: [recipient("Anna", { status: "waiting", relay: true })] };
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const text = render({ menu, file, sender, style: plain, upgrade }).join("\n");
  assert.match(text, /Anna\s+no direct route; waiting for them to connect through the relay$/m);
  assert.doesNotMatch(text, /r allow/);
});

test("the relay fallback reads as such", () => {
  const menu = { phase: "sending" as const, relay: true, names: [], cursor: 0 };
  const text = (fields: Partial<Recipient>) =>
    render({
      menu,
      file,
      sender: { recipients: [recipient("Anna", fields)] },
      style: plain,
      upgrade,
    }).join("\n");
  assert.match(text({ status: "connecting" }), /Anna\s+connecting…/);
  assert.match(text({ status: "connecting", turn: false, stalled: true }), /the relay is down/);
  assert.match(text({ status: "waiting", relay: true }), /connect through the relay/);
  assert.match(
    text({ status: "connecting", turn: true, relay: true }),
    /connecting through the relay…/,
  );
  assert.match(text({ status: "waiting", relay: true, noConnect: true }), /couldn't connect/);
  assert.match(
    text({ status: "waiting", noConnect: true, badLink: true }),
    /part of the link they used is wrong; send it again/,
  );
});

test("a failed recipient reads in the CLI's words, not the page's", async () => {
  const sst = await import("@fidant/transfer/sender-state");
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const errors = [
    sst.INTERRUPTED,
    sst.CHECKSUM_MISMATCH,
    sst.TOO_SMALL_FOR_TEXT,
    sst.CHECK_LIMIT,
    sst.CHECK_EXPIRED,
    sst.SENDER_OUTDATED,
    sst.RECIPIENT_OUTDATED,
    sst.FILE_LOST,
  ] as const;
  for (const error of errors) {
    const sender = { recipients: [recipient("Anna", { status: "failed", error })] };
    const text = render({ menu, file, sender, style: plain, upgrade }).join("\n");
    assert.doesNotMatch(text, /This page|this page|The recipient's page runs/);
    assert.doesNotMatch(text, /Anna\s+failed$/m, error);
    assert.ok(!text.includes(error), error);
  }
  const outdated = {
    recipients: [recipient("Anna", { status: "failed", error: sst.SENDER_OUTDATED })],
  };
  assert.match(
    render({ menu, file, sender: outdated, style: plain, upgrade }).join("\n"),
    /this CLI is older than the recipient's page; upgrade it with brew upgrade fidant-labs\/tap\/fidant$/m,
  );
  const lost = { recipients: [recipient("Anna", { status: "failed", error: sst.FILE_LOST })] };
  assert.match(
    render({ menu, file, sender: lost, style: plain, upgrade }).join("\n"),
    /a file can't be read any more, so this link no longer works$/m,
  );
});

test("a recipient back to waiting after an error says why, with or without a relay grant", async () => {
  const sst = await import("@fidant/transfer/sender-state");
  const menu = { phase: "sending" as const, relay: true, names: [], cursor: 0 };
  const text = (fields: Partial<Recipient>) =>
    render({
      menu,
      file,
      sender: { recipients: [recipient("Anna", fields)] },
      style: plain,
      upgrade,
    }).join("\n");
  const dropped =
    /the connection ended while the file was on its way; waiting for them to try again/;
  assert.match(text({ status: "waiting", relay: true, error: sst.INTERRUPTED }), dropped);
  assert.match(text({ status: "waiting", error: sst.INTERRUPTED }), dropped);
  assert.doesNotMatch(
    text({ status: "waiting", relay: true, error: sst.INTERRUPTED }),
    /through the relay/,
  );
  assert.match(
    text({ status: "waiting", error: sst.CHECK_EXPIRED }),
    /the safety number wasn't confirmed in time; waiting for them to try again/,
  );
  assert.match(text({ status: "waiting" }), /Anna\s+waiting for them to open the link$/m);
});

test("a row whose safety number differed says so under it, whatever it does next", async () => {
  const { CHECK_DIFFERS, CHECK_LIMIT } = await import("@fidant/transfer/sender-state");
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const said = [
    "      The safety number was marked as different.",
    "      A digit may have been misheard, or someone may have been in between.",
  ];
  const states: Partial<Recipient>[] = [
    { status: "waiting", error: CHECK_DIFFERS },
    { status: "connecting" },
    { status: "checking" },
    { status: "waiting", noConnect: true },
    { status: "failed", error: CHECK_LIMIT, locked: true },
  ];
  const checks = new Map([["id-Anna", { number: "482 913", said: false }]]);
  const lines = (fields: Partial<Recipient>) =>
    render({
      menu,
      file,
      sender: {
        recipients: [recipient("Anna", { check: true, ...fields }), recipient("Erik", {})],
      },
      style: plain,
      upgrade,
      checks,
    });
  for (const fields of states) {
    const shown = lines({ ...fields, lastCheck: "differed" });
    const row = shown.findIndex((line) => line.startsWith("› Anna"));
    assert.deepEqual(shown.slice(row + 1, row + 3), said, fields.status);
    assert.equal(shown.filter((line) => said.includes(line)).length, 2, "Erik's row has none");
    assert.ok(!lines(fields).some((line) => said.includes(line)));
    assert.ok(
      said.every((line) => line.length <= 80),
      "it fits in 80 columns",
    );
  }
});

test("a row whose delivery may have arrived says so under it and in the count, and a warning comes first", async () => {
  const { INTERRUPTED } = await import("@fidant/transfer/sender-state");
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const lines = (fields: Partial<Recipient>) =>
    render({
      menu,
      file,
      sender: { recipients: [recipient("Anna", { unconfirmed: true, ...fields })] },
      style: plain,
      upgrade,
    });
  const now = "      What you sent may have arrived. Ask Anna before you send it again.";
  const earlier = "      An earlier try may have arrived. Ask Anna before you send it again.";
  assert.ok(Math.max(now.length, earlier.length) <= 80);
  const lost = lines({ status: "waiting", error: INTERRUPTED });
  assert.ok(lost.includes(now));
  const row = lost.find((line) => line.includes("interrupted"));
  assert.match(row ?? "", /Anna\s+interrupted at the end; the link still works$/);
  assert.match(
    lines({ status: "waiting", error: INTERRUPTED, retried: true }).join("\n"),
    /Anna\s+interrupted; the link still works$/m,
    "a later try, lost anywhere",
  );
  assert.ok(lost.includes("  0 of 1 delivered, 1 may have arrived"));
  const again = lines({ status: "waiting", retried: true, lastCheck: "cut" });
  assert.ok(again.includes(earlier));
  assert.match(again.join("\n"), /waiting for them to open the link again$/m);
  assert.doesNotMatch(again.join("\n"), /safety number/, "one plain line at most");
  const warned = lines({ status: "waiting", retried: true, lastCheck: "differed" });
  assert.equal(
    warned.indexOf(earlier),
    warned.indexOf("      The safety number was marked as different.") + 2,
  );
  const done = lines({ status: "delivered" });
  assert.ok(done.includes("  1 of 1 delivered"));
  assert.doesNotMatch(done.join("\n"), /may have arrived/);
});

test("a row whose check was cut off says so under it, unless the row says it", async () => {
  const { CHECK_EXPIRED, CHECK_LIMIT } = await import("@fidant/transfer/sender-state");
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const said = "      An earlier connection ended before the safety number was confirmed.";
  assert.ok(said.length <= 80);
  const lines = (fields: Partial<Recipient>) =>
    render({
      menu,
      file,
      sender: { recipients: [recipient("Anna", { check: true, lastCheck: "cut", ...fields })] },
      style: plain,
      upgrade,
    });
  const says = (fields: Partial<Recipient>) => lines(fields).includes(said);
  assert.ok(says({ status: "waiting" }));
  assert.match(
    lines({ status: "waiting" }).join("\n"),
    /waiting for them to open the link again$/m,
  );
  assert.ok(says({ status: "connecting" }));
  assert.ok(!says({ status: "waiting", error: CHECK_EXPIRED }));
  assert.ok(!says({ status: "failed", error: CHECK_LIMIT, locked: true }));
});

test("names, notices and messages reach the terminal without control or format characters", () => {
  const evil = "a\x1b]52;c;cHduZWQ=\x07b‮c\x9bd";
  const setup = render({
    menu: { ...initialMenu([evil], false), notice: `Copied ${evil}'s link.` },
    file: { name: `${evil}.txt`, size: 1 },
    style: plain,
    upgrade,
    messages: [`${evil}: the connection closed.`],
  });
  const sending = render({
    menu: { phase: "sending", relay: false, names: [], cursor: 0, from: evil },
    file,
    style: plain,
    upgrade,
    sender: { recipients: [recipient(evil, {})] },
  });
  for (const line of [...setup, ...sending]) {
    assert.doesNotMatch(line, /[\p{Cc}\p{Cf}]/u, JSON.stringify(line));
  }
  assert.ok(setup.some((line) => line.includes("a?]52;c;cHduZWQ=?b?c?d.txt")));
  assert.ok(sending.some((line) => line.includes("a?]52;c;cHduZWQ=?b?c?d")));
});

/** A secret text as menu.ts hands it to render: its META name and UTF-8 size, never shown. */
const secret = { name: "secret.txt", size: 1234, secrets: 1 };

test("a secret's header reads Secret, with no name or size, in both phases", () => {
  const setup = render({ menu: initialMenu(["Anna"], false), file: secret, style: plain, upgrade });
  assert.equal(setup[0], "  fidant", "the wordmark tops the menu");
  assert.equal(setup[1], "  Secret");
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const sending = render({ menu, file: secret, sender: { recipients: [] }, style: plain, upgrade });
  assert.equal(sending[1], "  Secret");
  for (const text of [setup.join("\n"), sending.join("\n")]) {
    assert.doesNotMatch(text, /secret\.txt|1234|1\.2 kB/);
  }
});

test("several secrets are numbered in the header", () => {
  const file = { name: "", size: 9, secrets: 2, files: [] };
  const lines = render({ menu: initialMenu([], false), file, style: plain, upgrade });
  assert.deepEqual(lines.slice(1, 4), ["  Secret 1", "  Secret 2", ""]);
});

test("a secret's recipient shows no speed, and its link hint says the secret", () => {
  const sender = {
    recipients: [recipient("Anna", { status: "receiving", bytesSent: 617, path: "direct" })],
  };
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0, shown: "id-Anna" };
  const speeds = new Map([["id-Anna", 617]]);
  const text = render({ menu, file: secret, sender, speeds, style: plain, upgrade }).join("\n");
  assert.match(text, /Anna\s+sending…\s+\(direct\)/);
  assert.doesNotMatch(text, /%|[█░]|\/s/);
  assert.match(text, /This link holds the key to the secret\. v hides it\./);
  assert.match(
    render({ menu, file, sender, speeds, style: plain, upgrade }).join("\n"),
    /This link holds the key to the file\./,
  );
});

test("a secret the connection couldn't carry reads in red, its link still listed", async () => {
  const sst = await import("@fidant/transfer/sender-state");
  const failed = recipient("Anna", { status: "failed", error: sst.TOO_SMALL_FOR_TEXT });
  const words = "the secret wasn't sent this time: its length would have shown on this connection";
  assert.equal(recipientStatus(failed, 1234, undefined, plain, false, "secret", upgrade), words);
  assert.equal(
    recipientStatus(failed, 1234, undefined, ansi, false, "secret", upgrade),
    ansi.red(words),
  );
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const text = render({
    menu,
    file: secret,
    sender: { recipients: [failed] },
    style: plain,
    upgrade,
  });
  assert.ok(
    text.some((line) =>
      /^› Anna\s+the secret wasn't sent this time: its length would have shown on this connection$/.test(
        line,
      ),
    ),
  );
});

test("a dropped secret says the secret was on its way", async () => {
  const sst = await import("@fidant/transfer/sender-state");
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const sender = {
    recipients: [recipient("Anna", { status: "waiting", error: sst.INTERRUPTED })],
  };
  assert.match(
    render({ menu, file: secret, sender, style: plain, upgrade }).join("\n"),
    /the connection ended while the secret was on its way; waiting for them to try again/,
  );
});

test("the footer names s only where the share menu is offered", () => {
  const sender = { recipients: [recipient("Anna", { status: "waiting", ask: "attempt-1" })] };
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const shared = render({ menu, file, sender, style: plain, upgrade, share: true });
  assert.ok(
    shared.includes(
      "  ↑↓ move · c copy link · v view link · s share · r allow relay · a/+ add · d remove · q quit",
    ),
  );
  for (const share of [false, undefined]) {
    const text = render({
      menu,
      file,
      sender,
      style: plain,
      upgrade,
      ...(share === false && { share }),
    }).join("\n");
    assert.doesNotMatch(text, /\bs share/);
    assert.match(text, /c copy link · v view link · r allow relay/);
  }
});

test("progress never passes 100%, as the bundle's header counts in bytesSent", () => {
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const sender = { recipients: [recipient("Anna", { status: "receiving", bytesSent: 2_000_100 })] };
  const text = render({ menu, file, sender, style: plain, upgrade }).join("\n");
  assert.match(text, /Anna\s+█{20} 100%/);
  assert.doesNotMatch(text, /\d{4,}%|[2-9]\d\d%|1[1-9]\d%|10[1-9]%/);
});

test("several items are a transfer: the header lists each file, then Secret, and no speed shows", () => {
  const several = {
    name: "",
    size: 3_001_234,
    secrets: 1,
    files: [file, { name: "notes.txt", size: 1_000_000 }],
  };
  const setup = render({
    menu: initialMenu(["Anna"], false),
    file: several,
    style: plain,
    upgrade,
  });
  assert.deepEqual(setup.slice(1, 5), [
    "  dump.sql  2.0 MB",
    "  notes.txt  1.0 MB",
    "  Secret",
    "",
  ]);
  assert.doesNotMatch(setup.join("\n"), /1234|3\.0 MB/);
  const sender = {
    recipients: [recipient("Anna", { status: "receiving", bytesSent: 1_500_000, path: "direct" })],
  };
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0, shown: "id-Anna" };
  const speeds = new Map([["id-Anna", 41_000_000]]);
  const text = render({ menu, file: several, sender, speeds, style: plain, upgrade }).join("\n");
  assert.doesNotMatch(text, /\/s/, "no speed beside a secret");
  assert.match(text, /This link holds the key to the transfer\. v hides it\./);
  const files = { ...several, secrets: 0 };
  assert.match(
    render({ menu, file: files, sender, speeds, style: plain, upgrade }).join("\n"),
    /41 MB\/s/,
    "files alone show their speed",
  );
});

test("files with a secret show no bar or percentage, files alone do", () => {
  const sender = {
    recipients: [recipient("Anna", { status: "receiving", bytesSent: 617, path: "direct" })],
  };
  const menu = { phase: "sending" as const, relay: false, names: [], cursor: 0 };
  const speeds = new Map([["id-Anna", 617]]);
  const items = [file, { name: "notes.txt", size: 1_000_000 }];
  const withSecret = { name: "", size: 3_001_234, secrets: 1, files: items };
  const text = render({ menu, file: withSecret, sender, speeds, style: plain, upgrade }).join("\n");
  assert.match(text, /Anna\s+sending…/);
  assert.doesNotMatch(text, /%|[█░]|\/s/);
  const plainFiles = { name: "", size: 3_000_000, files: items };
  assert.match(
    render({ menu, file: plainFiles, sender, speeds, style: plain, upgrade }).join("\n"),
    /%/,
  );
});
