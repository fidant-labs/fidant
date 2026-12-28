import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { MAX_LINKS } from "@fidant/protocol";
import { MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import { encodeFields, type Field } from "@fidant/transfer/form";
import {
  decodeInit,
  FORM_PADDED_BYTES,
  FrameReader,
  padJson,
  SenderKind,
} from "@fidant/transfer/frames";
import { deriveFileKey } from "@fidant/transfer/keys";
import { parseRecipientLocation } from "@fidant/transfer/link";
import { createRequest, joinRequest, parseRequestLink } from "@fidant/transfer/request";
import { TAKE_MS } from "@fidant/transfer/request-pin";
import { PROGRESS_INTERVAL_MS } from "@fidant/transfer/send-file";
import {
  acceptingChannel,
  fakes,
  openInfo,
  receivingChannel,
  silentChannel,
} from "@fidant/transfer/sender-fakes";
import { EXIT } from "./exit-codes.ts";
import { upgradeHow } from "./install.ts";
import { NAME_TAKEN, NO_MORE_LINKS, RUN_ENDED } from "./link-output.ts";
import { drawLine, ERASE_LINE } from "./name-line.ts";
import { type ChoiceField, pickList, pickPrompt } from "./pick.ts";
import { DROPPED, eraseDrawn, fieldPrompt, QUIET_MS } from "./secret-input.ts";
import type { SendOutcome } from "./send.ts";
import {
  combinedExitCode,
  exitCodeFor,
  messageFor,
  namedMessageFor,
  runSend,
  TAKEN,
  UNSENDABLE,
} from "./send-command.ts";
import { FORM_CHANGED, type SenderInput } from "./sender.ts";

const WAIT_MS = 60_000;

let dir = "";

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "fidant-send-command-"));
  await writeFile(join(dir, "file.txt"), "hello");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

for (const isTTY of [false, true]) {
  test(`-y prints one link on stdout and no key on stderr${isTTY ? " (a terminal)" : ""}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const out: string[] = [];
    let err = "";
    let printed: () => void = () => {};
    const linked = new Promise<void>((resolve) => {
      printed = resolve;
    });
    const code = runSend({
      paths: [join(dir, "file.txt")],
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
      relayUrls: undefined,
      waitMs: WAIT_MS,
      sender: fakes().seams,
      io: {
        out(line) {
          out.push(line);
          printed();
        },
        err: {
          isTTY,
          write(text) {
            err += text;
          },
        },
      },
    });
    await linked;
    t.mock.timers.tick(WAIT_MS);
    assert.equal(await code, EXIT.timeout);

    assert.equal(out.length, 1, "stdout is exactly one line");
    const link = out[0] as string;
    assert.ok(!link.includes("\n"));
    const url = new URL(link);
    assert.equal(url.origin, "https://fidant.test");
    assert.ok(url.hash.length > 1, "the key is in the fragment");
    const parsed = parseRecipientLocation(url);
    assert.ok(parsed, "a link the receive page reads");

    assert.match(err, /Nobody took the file in time\./);
    for (const needle of [link, url.hash, parsed.secret]) {
      assert.ok(!err.includes(needle), "stderr carries neither the link nor its key");
    }
  });
}

/** An attempt ID as the server makes them: 22 base64url characters. */
const ATTEMPT = "A".repeat(22);
const SECRET = "hunter2 🔑";

/** Runs the CLI on the fakes until the link is out, then joins it once. */
async function joined(input: SenderInput, isTTY: boolean, upgrade?: string) {
  const f = fakes();
  const out: string[] = [];
  const err = { text: "" };
  let printed: () => void = () => {};
  const linked = new Promise<void>((resolve) => {
    printed = resolve;
  });
  const code = runSend({
    ...input,
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    waitMs: WAIT_MS,
    ...(upgrade !== undefined && { upgrade }),
    sender: { ...f.seams, setupTimeoutMs: WAIT_MS * 10 },
    io: {
      out(line) {
        out.push(line);
        printed();
      },
      err: {
        isTTY,
        write(text) {
          err.text += text;
        },
      },
    },
  } as Parameters<typeof runSend>[0]);
  await linked;
  f.open();
  const host = f.sent.findLast((m) => m.t === "host");
  const linkId = host?.t === "host" ? (host.links[0] ?? "") : "";
  const peer = await f.join(linkId, ATTEMPT);
  const secret = new URL(out[0] as string).hash.slice(1);
  return { code, out, err, peer, secret };
}

/** The secret, its UTF-8 length and its progress line never reach stderr. */
function assertNoSecret(err: string) {
  assert.ok(!err.includes(SECRET));
  assert.ok(!err.includes("hunter2"));
  assert.ok(!/Sent \d/.test(err), "no progress, which would show the length");
  assert.ok(!err.includes(` ${Buffer.byteLength(SECRET)} B`), "no length");
}

for (const isTTY of [false, true]) {
  test(`a secret on a connection too small for it exits 21 with the unsendable message${isTTY ? " (a terminal)" : ""}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const run = await joined({ texts: [SECRET] }, isTTY);
    run.peer.onOpen?.(silentChannel(), openInfo("direct", 16384));
    assert.equal(await run.code, EXIT.failed);
    assert.equal(
      UNSENDABLE,
      "Nothing was sent, because the text's length would have shown on this connection.",
    );
    assert.ok(run.err.text.endsWith(`${UNSENDABLE}\n`));
    assert.equal(run.out.length, 1);
    assertNoSecret(run.err.text);
  });

  test(`a declined secret says the secret, with no progress${isTTY ? " (a terminal)" : ""}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const run = await joined({ texts: [SECRET] }, isTTY);
    run.peer.onOpen?.(acceptingChannel(run.secret, ATTEMPT, 0, 0, "decline"), openInfo());
    assert.equal(await run.code, EXIT.declined);
    assert.match(run.err.text, /The recipient declined the secret\.\n$/);
    assertNoSecret(run.err.text);
  });
}

test("a declined file still says the file", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ paths: [join(dir, "file.txt")] }, false);
  run.peer.onOpen?.(acceptingChannel(run.secret, ATTEMPT, 0, 0, "decline"), openInfo());
  assert.equal(await run.code, EXIT.declined);
  assert.match(run.err.text, /The recipient declined the file\.\n$/);
});

test("a file the recipient declines after accepting it is a decline too (0222)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ paths: [join(dir, "file.txt")] }, false);
  run.peer.onOpen?.(acceptingChannel(run.secret, ATTEMPT, 0, 0, "stop"), openInfo());
  assert.equal(await run.code, EXIT.declined);
  assert.match(run.err.text, /Sending…\nThe recipient declined the file\.\n$/);
});

test("a secret nobody takes says the secret", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ texts: [SECRET] }, true);
  run.peer.onClose?.("channel-closed");
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
  assert.match(run.err.text, /Nobody took the secret in time\.\n$/);
  assertNoSecret(run.err.text);
});

for (const isTTY of [false, true]) {
  test(`files with a secret show no progress, which would show its length${isTTY ? " (a terminal)" : ""}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const file = join(dir, "file.txt");
    /** stderr once the whole bundle went out, and the run ended unreceipted. */
    const sent = async (input: SenderInput) => {
      const run = await joined(input, isTTY);
      const channel = acceptingChannel(run.secret, ATTEMPT, 1);
      let frames = 0;
      const send = channel.send.bind(channel) as (data: Uint8Array) => void;
      Object.assign(channel, {
        send(data: Uint8Array) {
          frames += 1;
          send(data);
        },
      });
      run.peer.onOpen?.(channel, openInfo());
      // INIT, META, one CHUNK and END, then the tick that reports the CHUNK's progress.
      while (frames < 4) {
        await tick();
      }
      t.mock.timers.tick(PROGRESS_INTERVAL_MS);
      run.peer.onClose?.("channel-closed");
      t.mock.timers.tick(WAIT_MS);
      await run.code;
      return run.err.text;
    };
    assert.match(
      await sent({ paths: [file, file] }),
      /Sent \d.*\(100%\)/,
      "files alone show progress",
    );
    const err = await sent({ paths: [file, file], texts: [SECRET] });
    assertNoSecret(err);
    assert.doesNotMatch(err, /\d+%|\/s/, "no percentage and no speed");
    assert.match(
      err,
      /The connection was lost while the transfer was on its way, and it wasn't confirmed as delivered in time\. It may have arrived, so ask them before you send it again\.\n$/,
    );
  });
}

test("each ending without the menu has its own exit code (0057)", () => {
  const codes: Record<SendOutcome, number> = {
    delivered: 0,
    declined: 20,
    mismatch: 21,
    unsendable: 21,
    unfillable: 21,
    outdated: 21,
    "peer-outdated": 21,
    "too-slow": 21,
    closed: 20,
    "used-up": 21,
    failed: 21,
    timeout: 124,
    interrupted: 124,
    taken: 1,
    differs: 1,
    "no-number": 1,
  };
  for (const [outcome, code] of Object.entries(codes)) {
    assert.equal(exitCodeFor(outcome as SendOutcome), code, outcome);
  }
});

test("a recipient page on an older frame version exits 21 and asks them to reload", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ paths: [join(dir, "file.txt")] }, false);
  run.peer.onClose?.("peer-outdated", "", undefined);
  assert.equal(await run.code, EXIT.failed);
  assert.match(run.err.text, /The recipient's page is older; they should reload it\.\n$/);
  assert.equal(run.out.length, 1, "stdout holds only the link");
});

test("a CLI older than the recipient's page exits 21 and names its upgrade", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ paths: [join(dir, "file.txt")] }, false, upgradeHow("brew"));
  run.peer.onClose?.("outdated", "", undefined);
  assert.equal(await run.code, EXIT.failed);
  assert.ok(
    run.err.text.endsWith(
      "This CLI is older than the recipient's page; upgrade it with brew upgrade fidant.\n",
    ),
  );
  assert.equal(run.out.length, 1, "stdout holds only the link");
});

test("without an upgrade given, the hint is for how this copy was installed (a checkout here)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ paths: [join(dir, "file.txt")] }, false);
  run.peer.onClose?.("outdated", "", undefined);
  assert.equal(await run.code, EXIT.failed);
  assert.ok(
    run.err.text.endsWith(
      "This CLI is older than the recipient's page; update its checkout with git pull and pnpm install.\n",
    ),
  );
  assert.equal(run.out.length, 1, "stdout holds only the link");
});

test("several recipients exit 0 only when all were delivered, else failed > declined > timeout (0070)", () => {
  const cases: [SendOutcome[], number][] = [
    [["delivered"], 0],
    [["delivered", "delivered", "delivered"], 0],
    [["timeout"], 124],
    [["declined"], 20],
    [["failed"], 21],
    [["delivered", "timeout"], 124],
    [["delivered", "interrupted"], 124],
    [["timeout", "declined"], 20],
    [["declined", "timeout", "delivered"], 20],
    [["failed", "declined", "delivered"], 21],
    [["timeout", "mismatch"], 21],
    [["unsendable", "declined"], 21],
    [["delivered", "failed", "timeout"], 21],
    [[], 21],
  ];
  for (const [outcomes, code] of cases) {
    assert.equal(combinedExitCode(outcomes), code, outcomes.join(", "));
  }
});

test("a delivery's end line says that it went straight only when it did", () => {
  for (const say of [messageFor, namedMessageFor]) {
    const line = /^delivered straight to their device\b.* It didn't go through our relay\.$/i;
    assert.match(say("delivered", "file", "", true), line);
    assert.doesNotMatch(say("delivered", "file", ""), /straight|relay/);
  }
});

/** Runs the CLI with --to names on the fakes until every link is out. */
async function named(input: SenderInput, names: string[], isTTY: boolean, upgrade?: string) {
  const f = fakes();
  const out: string[] = [];
  const err = { text: "" };
  let printed: () => void = () => {};
  const linked = new Promise<void>((resolve) => {
    printed = resolve;
  });
  const code = runSend({
    ...input,
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    waitMs: WAIT_MS,
    names,
    ...(upgrade && { upgrade }),
    sender: { ...f.seams, setupTimeoutMs: WAIT_MS * 10 },
    io: {
      out(line) {
        out.push(line);
        if (out.length === names.length) {
          printed();
        }
      },
      err: {
        isTTY,
        write(text) {
          err.text += text;
        },
      },
    },
  } as Parameters<typeof runSend>[0]);
  await linked;
  f.open();
  const host = f.sent.findLast((m) => m.t === "host");
  const linkIds = host?.t === "host" ? host.links : [];
  const links = out.map((line) => line.slice(line.indexOf("\t") + 1));
  /** Joins the link at `index`; its recipient's secret is the link's fragment. */
  const join = async (index: number, attempt: string) => ({
    peer: await f.join(linkIds[index] ?? "", attempt),
    secret: new URL(links[index] as string).hash.slice(1),
  });
  return { code, out, err, links, join };
}

/** Neither a link nor its key reaches stderr. */
function assertNoLinks(err: string, links: string[]) {
  for (const link of links) {
    const url = new URL(link);
    const parsed = parseRecipientLocation(url);
    assert.ok(parsed, "a link the receive page reads");
    for (const needle of [link, url.hash, parsed.secret]) {
      assert.ok(!err.includes(needle), "stderr carries neither the link nor its key");
    }
  }
}

for (const isTTY of [false, true]) {
  test(`--to names print one name<TAB>link line each, in order, and end one by one${isTTY ? " (a terminal)" : ""}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const run = await named({ paths: [join(dir, "file.txt")] }, ["Anna", "Build box"], isTTY);
    assert.equal(run.out.length, 2, "one line per name, before anyone joins");
    assert.match(run.out[0] as string, /^Anna\thttps:\/\/fidant\.test\/\S+#\S+$/);
    assert.match(run.out[1] as string, /^Build box\thttps:\/\/fidant\.test\/\S+#\S+$/);
    assert.notEqual(run.links[0], run.links[1]);
    assert.match(run.err.text, /^Send each link to its recipient\. Waiting for them to open it…\n/);

    // Build box takes the file, then drops; Anna declines.
    const box = await run.join(1, `${"B".repeat(21)}A`);
    box.peer.onOpen?.(acceptingChannel(box.secret, `${"B".repeat(21)}A`, 1), openInfo());
    while (!run.err.text.includes("Build box: Sent 5 B of 5 B (100%)\n")) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    box.peer.onClose?.("channel-closed");
    const anna = await run.join(0, ATTEMPT);
    anna.peer.onOpen?.(acceptingChannel(anna.secret, ATTEMPT, 0, 0, "decline"), openInfo());
    while (!run.err.text.includes("Anna: declined the file.\n")) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    t.mock.timers.tick(WAIT_MS);
    // A decline outranks a timeout.
    assert.equal(await run.code, EXIT.declined);

    assert.equal(run.out.length, 2, "stdout holds only the two lines");
    assert.match(
      run.err.text,
      /Build box: the connection was lost while the file was on its way, and it wasn't confirmed as delivered in time\. It may have arrived, so ask them before you send it again\.\n$/,
    );
    assert.ok(!run.err.text.includes("\r"), "named progress is never one rewritten line");
    assert.doesNotMatch(run.err.text, /^The recipient|^Delivered|^Nobody/m, "no unnamed end line");
    assertNoLinks(run.err.text, run.links);
  });
}

test("the end line of one unnamed recipient says that it went straight only when it did", async () => {
  for (const [now, line] of [
    [
      "direct",
      /^Delivered straight to their device: the recipient's checksum matches\. It didn't go through our relay\.$/m,
    ],
    [undefined, /^Delivered: the recipient's checksum matches\.$/m],
  ] as const) {
    const run = await joined({ paths: [join(dir, "file.txt")] }, false);
    run.peer.now = now;
    run.peer.onOpen?.(receivingChannel(run.secret, ATTEMPT), openInfo("direct"));
    assert.equal(await run.code, EXIT.delivered);
    assert.match(run.err.text, line);
  }
});

test("a named recipient's end line says that it went straight", async () => {
  const run = await named({ paths: [join(dir, "file.txt")] }, ["Anna"], false);
  const anna = await run.join(0, ATTEMPT);
  anna.peer.onOpen?.(receivingChannel(anna.secret, ATTEMPT), openInfo("direct"));
  assert.equal(await run.code, EXIT.delivered);
  assert.match(
    run.err.text,
    /^Anna: delivered straight to their device, the checksum matches\. It didn't go through our relay\.$/m,
  );
});

test("a frame version mismatch ends a named recipient with the menu's words after its name", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await named(
    { paths: [join(dir, "file.txt")] },
    ["Anna", "Bo"],
    false,
    upgradeHow("brew"),
  );
  const anna = await run.join(0, ATTEMPT);
  anna.peer.onClose?.("outdated", "", undefined);
  const bo = await run.join(1, `${"B".repeat(21)}A`);
  bo.peer.onClose?.("peer-outdated", "", undefined);
  assert.equal(await run.code, EXIT.failed);
  assert.ok(
    run.err.text.includes(
      "Anna: this CLI is older than the recipient's page; upgrade it with brew upgrade fidant.\n",
    ),
  );
  assert.ok(run.err.text.includes("Bo: the recipient's page is older; they should reload it.\n"));
  assert.equal(run.out.length, 2, "stdout holds only the two lines");
  assertNoLinks(run.err.text, run.links);
});

test("one --to name prints one name<TAB>link line and ends with its own code", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await named({ paths: [join(dir, "file.txt")] }, ["Anna"], false);
  assert.equal(run.out.length, 1);
  assert.ok((run.out[0] as string).startsWith("Anna\thttps://fidant.test/"));
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
  assert.equal(
    run.err.text,
    "Send this link to the recipient. Waiting for them to open it…\nAnna: nobody took the file in time.\n",
  );
});

test("a secret to two names shows neither the secret nor its length, nor a link", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await named({ texts: [SECRET] }, ["Anna", "Bo"], true);
  assert.equal(run.out.length, 2);
  const bo = await run.join(1, `${"B".repeat(21)}A`);
  bo.peer.onOpen?.(acceptingChannel(bo.secret, `${"B".repeat(21)}A`, 0, 0, "decline"), openInfo());
  while (!run.err.text.includes("Bo: declined the secret.\n")) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.declined);
  assert.match(run.err.text, /Anna: nobody took the secret in time\.\n/);
  assertNoSecret(run.err.text);
  assertNoLinks(run.err.text, run.links);
});

/** A stand-in for `process` as where signals arrive. */
function signals() {
  const emitter = new EventEmitter();
  const events = emitter as unknown as Pick<NodeJS.Process, "on" | "once" | "off">;
  const listening = () =>
    ["SIGHUP", "SIGINT", "SIGTERM"].reduce((n, signal) => n + emitter.listenerCount(signal), 0);
  return { emitter, events, listening };
}

/** Runs the CLI on the fakes with `events` until the link is out. */
async function linkedWith(events: Pick<NodeJS.Process, "on" | "once" | "off">) {
  const f = fakes();
  const out: string[] = [];
  const err = { text: "" };
  let printed: () => void = () => {};
  const linked = new Promise<void>((resolve) => {
    printed = resolve;
  });
  const code = runSend({
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    waitMs: WAIT_MS,
    sender: f.seams,
    events,
    io: {
      out(line) {
        out.push(line);
        printed();
      },
      err: {
        write(text) {
          err.text += text;
        },
      },
    },
  });
  await linked;
  f.open();
  return { f, code, out, err };
}

for (const [signal, exit] of [
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const) {
  test(`${signal} without the menu closes the socket, then exits ${exit} with no outcome line`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const s = signals();
    const run = await linkedWith(s.events);
    assert.equal(s.listening(), 3, "a handler for each signal");
    const release = run.f.holdClose();
    s.emitter.emit(signal, signal);
    const pending = new Promise<"pending">((resolve) => setImmediate(() => resolve("pending")));
    assert.equal(await Promise.race([run.code, pending]), "pending", "waits for the close");
    assert.equal(run.f.closes(), 1, "the socket is closing");
    release();
    assert.equal(await run.code, exit);
    assert.equal(s.listening(), 0, "the handlers are gone after the run");
    assert.ok(!run.err.text.includes("The transfer failed."));
    assert.equal(run.out.length, 1, "stdout holds only the link");
  });
}

test("a signal before the link is out exits 128+N with no link", async () => {
  const s = signals();
  const f = fakes();
  const out: string[] = [];
  let err = "";
  const code = runSend({
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    waitMs: WAIT_MS,
    sender: f.seams,
    events: s.events,
    io: {
      out(line) {
        out.push(line);
      },
      err: {
        write(text) {
          err += text;
        },
      },
    },
  });
  s.emitter.emit("SIGINT", "SIGINT");
  assert.equal(await code, 130);
  assert.deepEqual(out, [], "no link");
  assert.equal(err, "");
  assert.equal(f.closes(), 1, "the socket is closed");
  assert.equal(s.listening(), 0);
});

test("a file that can't be opened exits 1 and says why, with nothing on stdout", async () => {
  const s = signals();
  const out: string[] = [];
  let err = "";
  const code = await runSend({
    paths: [join(dir, "missing.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    waitMs: WAIT_MS,
    sender: fakes().seams,
    events: s.events,
    io: {
      out(line) {
        out.push(line);
      },
      err: {
        write(text) {
          err += text;
        },
      },
    },
  });
  assert.equal(code, EXIT.error);
  assert.equal(err, "Could not start sending: no such file or directory (ENOENT)\n");
  assert.deepEqual(out, []);
  assert.equal(s.listening(), 0);
});

test("a run that ends on its own leaves no signal handler behind", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const s = signals();
  const run = await linkedWith(s.events);
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
  assert.equal(s.listening(), 0);
  assert.match(run.err.text, /Nobody took the file in time\.\n$/);
});

test("a signal with several --to names closes the socket and exits 128+N with no end line", async () => {
  const s = signals();
  const f = fakes();
  const out: string[] = [];
  let err = "";
  let printed: () => void = () => {};
  const linked = new Promise<void>((resolve) => {
    printed = resolve;
  });
  const code = runSend({
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    waitMs: WAIT_MS,
    names: ["Anna", "Bo"],
    sender: f.seams,
    events: s.events,
    io: {
      out(line) {
        out.push(line);
        if (out.length === 2) {
          printed();
        }
      },
      err: {
        write(text) {
          err += text;
        },
      },
    },
  });
  await linked;
  f.open();
  s.emitter.emit("SIGTERM", "SIGTERM");
  assert.equal(await code, 143);
  assert.equal(f.closes(), 1, "the socket is closed");
  assert.equal(s.listening(), 0);
  assert.equal(out.length, 2, "stdout holds only the two lines");
  assert.equal(err, "Send each link to its recipient. Waiting for them to open it…\n");
});

/** A terminal on stdin for + (add-keys.ts), recording what the run did to it. */
function fakeKeys(rawFails = false) {
  const stdin = Object.assign(new EventEmitter(), {
    raw: false,
    reading: false,
    setRawMode(raw: boolean) {
      if (raw && rawFails) {
        throw new Error("not a terminal");
      }
      stdin.raw = raw;
      return stdin;
    },
    resume() {
      stdin.reading = true;
      return stdin;
    },
    pause() {
      stdin.reading = false;
      return stdin;
    },
  });
  const type = (text: string) => stdin.emit("data", Buffer.from(text, "utf8"));
  /** Cooked mode, paused and not listened to. */
  const untouched = () => !stdin.raw && !stdin.reading && stdin.listenerCount("data") === 0;
  return { stdin, type, untouched };
}

/** Runs the CLI with --to names and keys on a terminal, until every --to link is out. */
async function keyed(names: string[], rawFails = false) {
  const f = fakes();
  const keys = fakeKeys(rawFails);
  const s = signals();
  const exits: number[] = [];
  const out: string[] = [];
  const err = { text: "" };
  let printed: () => void = () => {};
  const linked = new Promise<void>((resolve) => {
    printed = resolve;
  });
  const code = runSend({
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    waitMs: WAIT_MS,
    names,
    keys: keys.stdin as unknown as NodeJS.ReadStream,
    events: s.events,
    exit: (n) => void exits.push(n),
    sender: { ...f.seams, setupTimeoutMs: WAIT_MS * 10 },
    io: {
      out(line) {
        out.push(line);
        if (out.length === names.length) {
          printed();
        }
      },
      err: {
        isTTY: true,
        write(text) {
          err.text += text;
        },
      },
    },
  });
  await linked;
  f.open();
  /** The link IDs of the last host message, in the order the links went out. */
  const hosted = () => {
    const host = f.sent.findLast((m) => m.t === "host");
    return host?.t === "host" ? host.links : [];
  };
  const links = () => out.map((line) => line.slice(line.indexOf("\t") + 1));
  /** Whether no listener of the run is left on `events`. */
  const unlistened = () =>
    s.listening() +
      s.emitter.listenerCount("uncaughtException") +
      s.emitter.listenerCount("unhandledRejection") ===
    0;
  return { f, keys, s, exits, out, err, code, hosted, links, unlistened };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Lets the event loop run for `ms` of real time, under mocked timers. */
async function turns(ms: number) {
  for (const end = performance.now() + ms; performance.now() < end; ) {
    await tick();
  }
}

test("+, a name and Enter print name<TAB>link on stdout, and the added recipient's wait starts then", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await keyed(["Anna"]);
  assert.ok(run.keys.stdin.raw, "keys are read once the --to links are out");
  assert.equal(
    run.err.text,
    "Send this link to the recipient, or press + to add another. Waiting for them to open it…\n",
  );
  t.mock.timers.tick(WAIT_MS / 2);
  run.keys.type("+Bo\r");
  assert.equal(run.out.length, 2);
  assert.match(run.out[1] as string, /^Bo\thttps:\/\/fidant\.test\/\S+#\S+$/);
  assert.ok(parseRecipientLocation(new URL(run.links()[1] as string)), "a link the page reads");
  assert.ok(run.err.text.endsWith(`${ERASE_LINE}Bo: link printed. Waiting for them to open it…\n`));
  // Anna's wait ends; Bo's, from when Bo was added, goes on and the run waits for it.
  t.mock.timers.tick(WAIT_MS / 2);
  assert.equal(await Promise.race([run.code, tick().then(() => "pending")]), "pending");
  assert.ok(run.err.text.endsWith("Anna: nobody took the file in time.\n"));
  t.mock.timers.tick(WAIT_MS / 2);
  assert.equal(await run.code, EXIT.timeout);
  assert.ok(run.err.text.endsWith("Bo: nobody took the file in time.\n"));
  assert.ok(run.keys.untouched(), "the terminal is given back before the run returns");
  assert.ok(run.unlistened());
  assert.ok(!run.err.text.includes(RUN_ENDED), "the line was closed");
  assertNoLinks(run.err.text, run.links());
});

test("an added recipient's outcome counts in the exit code", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await keyed(["Anna"]);
  run.keys.type("+Bo\r");
  const bo = run.hosted()[1] as string;
  const peer = await run.f.join(bo, ATTEMPT);
  const secret = new URL(run.links()[1] as string).hash.slice(1);
  peer.onOpen?.(acceptingChannel(secret, ATTEMPT, 0, 0, "decline"), openInfo());
  while (!run.err.text.includes("Bo: declined the file.\n")) {
    await tick();
  }
  t.mock.timers.tick(WAIT_MS);
  // Anna's timeout alone would be 124; Bo's decline outranks it.
  assert.equal(await run.code, EXIT.declined);
});

test("a typed name that this run has had is refused and the line stays open with it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await keyed(["Anna", "Cy"]);
  assert.ok(
    run.err.text.startsWith(
      "Send each link to its recipient, or press + to add one. Waiting for them to open it…\n",
    ),
  );
  t.mock.timers.tick(WAIT_MS / 2);
  run.keys.type("+Bo\r");
  // Anna and Cy have ended; Bo goes on.
  t.mock.timers.tick(WAIT_MS / 2);
  for (const typed of [" Anna ", "Bo"]) {
    run.keys.type(`+${typed}`);
    run.err.text = "";
    run.keys.type("\r");
    assert.equal(run.err.text, `${ERASE_LINE}${NAME_TAKEN}\n${drawLine(typed)}`, typed);
    run.keys.type("\x1b");
  }
  // A blank name closes the line and adds nobody.
  run.keys.type("+  \r");
  assert.equal(run.out.length, 3, "nothing more on stdout");
  t.mock.timers.tick(WAIT_MS / 2);
  assert.equal(await run.code, EXIT.timeout);
});

test("a status line while the Name: line is open goes above it, and the line is drawn again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await keyed(["Anna"]);
  run.keys.type("+Bo");
  run.err.text = "";
  await run.f.join(run.hosted()[0] as string, ATTEMPT);
  while (!run.err.text.includes("Connecting")) {
    await tick();
  }
  assert.equal(run.err.text, `${ERASE_LINE}Anna: opened the link. Connecting…\n${drawLine("Bo")}`);
  run.keys.type("\x03");
  assert.equal(await run.code, 130);
});

test("the run ends when every recipient has, even with the Name: line open", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await keyed(["Anna"]);
  run.keys.type("+Bo");
  run.err.text = "";
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
  assert.equal(
    run.err.text,
    `${ERASE_LINE}Anna: nobody took the file in time.\n${drawLine("Bo")}${ERASE_LINE}${RUN_ENDED}\n`,
  );
  assert.equal(run.out.length, 1, "nobody was added");
  assert.ok(run.keys.untouched());
  assert.ok(run.unlistened());
});

test("a name past the last link the sender can add is refused, and nothing is printed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const names = Array.from({ length: MAX_LINKS }, (_, i) => `R${i}`);
  const run = await keyed(names);
  run.keys.type("+Bo");
  run.err.text = "";
  run.keys.type("\r");
  assert.equal(run.err.text, `${ERASE_LINE}${NO_MORE_LINKS}\n`, "the line closes");
  assert.equal(run.out.length, MAX_LINKS);
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
});

for (const open of [false, true]) {
  test(`Ctrl-C ends the run as SIGINT does, with exit 130, the Name: line ${open ? "open" : "closed"}`, async () => {
    const run = await keyed(["Anna"]);
    run.keys.type(open ? "+Bo" : "+Bo\r");
    const before = run.err.text;
    const release = run.f.holdClose();
    run.keys.type("\x03");
    assert.ok(run.keys.untouched(), "the terminal is given back at once");
    assert.equal(await Promise.race([run.code, tick().then(() => "pending")]), "pending");
    assert.equal(run.f.closes(), 1, "the socket is closing");
    release();
    assert.equal(await run.code, 130);
    assert.equal(run.f.closes(), 1);
    assert.equal(run.err.text, open ? `${before}${ERASE_LINE}` : before, "no end line");
    assert.ok(run.unlistened());
    assert.equal(run.out.length, open ? 1 : 2);
  });
}

test("a terminal that won't go into raw mode costs the run only +", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await keyed(["Anna"], true);
  assert.ok(run.keys.untouched(), "the terminal is as it was");
  assert.equal(run.out.length, 1, "stdout has only the link");
  assert.match(run.out[0] as string, /^Anna\thttps:\/\/fidant\.test\/\S+#\S+$/);
  assert.ok(run.err.text.endsWith("+ is off: the terminal can't be read.\n"));
  assert.deepEqual(run.exits, []);
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
  assert.ok(run.unlistened());
  assertNoLinks(run.err.text, run.links());
});

test("a crash while keys are read restores the terminal, prints the reason and exits 1", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await keyed(["Anna"]);
  run.keys.type("+Bo");
  run.s.emitter.emit("uncaughtException", new Error("boom \x1b[2J"));
  assert.ok(run.keys.untouched());
  assert.ok(run.err.text.endsWith(`${ERASE_LINE}boom ?[2J\n`));
  assert.deepEqual(run.exits, [1]);
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
});

test("keys without --to names leave stdin untouched, and so does a run without keys", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const keys = fakeKeys();
  let resumed = false;
  keys.stdin.resume = () => {
    resumed = true;
    return keys.stdin;
  };
  let err = "";
  let printed: () => void = () => {};
  const linked = new Promise<void>((resolve) => {
    printed = resolve;
  });
  const stdinListeners = process.stdin.listenerCount("data");
  const code = runSend({
    paths: [join(dir, "file.txt")],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    waitMs: WAIT_MS,
    keys: keys.stdin as unknown as NodeJS.ReadStream,
    sender: fakes().seams,
    io: {
      out: () => printed(),
      err: {
        isTTY: true,
        write(text) {
          err += text;
        },
      },
    },
  });
  await linked;
  keys.type("+Bo\r");
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await code, EXIT.timeout);
  assert.ok(keys.untouched() && !resumed && keys.stdin.listenerCount("data") === 0);
  assert.ok(!err.includes("press +"));
  assert.equal(process.stdin.listenerCount("data"), stdinListeners);

  const run = await named({ paths: [join(dir, "file.txt")] }, ["Anna"], true);
  assert.equal(process.stdin.listenerCount("data"), stdinListeners, "process.stdin is never read");
  assert.equal(run.err.text, "Send this link to the recipient. Waiting for them to open it…\n");
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
});

/** Runs fidant submit on the fakes until the request's link is hosted. */
async function submitting(
  t: import("node:test").TestContext,
  input?: SenderInput,
  isTTY = false,
  more: Partial<Parameters<typeof runSend>[0]> = {},
  columns?: number,
) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const f = fakes();
  const request = parseRequestLink((await createRequest("https://fidant.test")).url);
  assert.ok(request);
  const answer = await joinRequest(request);
  const out: string[] = [];
  const err = { text: "" };
  let relayUrls: unknown;
  let connected: () => void = () => {};
  const connecting = new Promise<void>((resolve) => {
    connected = resolve;
  });
  const code = runSend({
    ...(input ?? { paths: [join(dir, "file.txt")] }),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: ["turn:relay.test:3478"],
    waitMs: WAIT_MS,
    target: answer,
    ...more,
    sender: {
      ...f.seams,
      connect(options) {
        relayUrls = options.relayUrls;
        connected();
        return f.seams.connect(options);
      },
      setupTimeoutMs: WAIT_MS * 10,
    },
    io: {
      out: (line) => out.push(line),
      err: {
        isTTY,
        columns,
        write(text) {
          err.text += text;
        },
      },
    },
  });
  await connecting;
  assert.deepEqual(relayUrls, ["turn:relay.test:3478"]);
  f.open();
  const linkId = answer.link.linkId;
  while (!f.sent.some((m) => m.t === "host" && m.links.includes(linkId))) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { f, code, out, err, answer, linkId };
}

test("fidant submit prints the key fingerprint once and no link, and sends the key first on each new attempt", async (t) => {
  const run = await submitting(t);
  assert.equal(run.err.text.split("\n")[0], `Key fingerprint: ${run.answer.fingerprint}`);
  const relays = () => run.f.sent.filter((m) => m.t === "relay" && m.link === run.linkId);
  const peer = await run.f.join(run.linkId, ATTEMPT);
  assert.deepEqual(relays(), [{ t: "relay", link: run.linkId, data: run.answer.jobKey }]);
  // The derived secret is the request's: the page's decline reaches the CLI.
  peer.onOpen?.(
    acceptingChannel(run.answer.link.secret, ATTEMPT, 0, 0, "decline", undefined, FILE_FORM),
    openInfo(),
  );
  assert.equal(await run.code, EXIT.declined);
  assert.deepEqual(run.out, [], "nothing on stdout");
  assert.equal(run.err.text.match(/Key fingerprint/g)?.length, 1);
  assert.ok(!run.err.text.includes(run.answer.link.secret), "no key on stderr");
  assert.ok(!run.err.text.includes(run.answer.link.url), "no request link on stderr");
});

test("fidant submit ends as taken, exit 1, when the wait runs out while the server still refuses the link", async (t) => {
  const run = await submitting(t);
  run.f.receive({ t: "error", code: "already-hosted" });
  t.mock.timers.tick(WAIT_MS - 1000);
  run.f.receive({ t: "error", code: "already-hosted" });
  t.mock.timers.tick(1000);
  assert.equal(await run.code, EXIT.error);
  assert.ok(run.err.text.endsWith(`${TAKEN}\n`));
  assert.equal(
    run.err.text.match(/holds this request for another connection/g)?.length,
    1,
    "said once",
  );
  assert.doesNotMatch(run.err.text, /reported an error/);
});

test("fidant submit names its own lost connection first, and ends as timed out while that may hold the request", async (t) => {
  const run = await submitting(t);
  t.mock.timers.tick(WAIT_MS - 1000);
  run.f.drop();
  run.f.open();
  run.f.receive({ t: "error", code: "already-hosted" });
  t.mock.timers.tick(1000);
  assert.equal(await run.code, EXIT.timeout);
  assert.match(
    run.err.text,
    /The server holds this request for another connection: the one this CLI lost, or another sender\. /,
  );
  assert.doesNotMatch(run.err.text, /most likely another sender/);
});

test("fidant submit times out with 124 when the last refusal is long past", async (t) => {
  const run = await submitting(t);
  run.f.receive({ t: "error", code: "already-hosted" });
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
  assert.match(run.err.text, /Nobody took the file in time\.\n$/);
});

const FILE_FORM = encodeFields([{ kind: "file", label: "Signed contract" }]);

/** Opens an attempt on the request's link whose page sends `form` and then declines. */
async function offerForm(
  run: Awaited<ReturnType<typeof submitting>>,
  form: Uint8Array<ArrayBuffer>,
) {
  const peer = await run.f.join(run.linkId, ATTEMPT);
  peer.onOpen?.(
    acceptingChannel(run.answer.link.secret, ATTEMPT, 0, 0, "decline", undefined, form),
    openInfo(),
  );
}

test("fidant submit fills a one-file form and prints its label on a terminal, made printable", async (t) => {
  const run = await submitting(t, undefined, true);
  // A zero-width space is no character a label refuses, but printable() replaces it.
  await offerForm(run, encodeFields([{ kind: "file", label: "Contract\u200b" }]));
  assert.equal(await run.code, EXIT.declined);
  assert.ok(run.err.text.includes("\r\x1b[KThe request asks for: Contract? (file)\n"));
  assert.ok(!run.err.text.includes("\u200b"));
  assert.deepEqual(run.out, [], "the label never goes to stdout");
});

test("fidant submit prints nothing about the label when stderr isn't a terminal, as in a CI job's log", async (t) => {
  const run = await submitting(t);
  await offerForm(run, encodeFields([{ kind: "file", label: "Signed contract" }]));
  assert.equal(await run.code, EXIT.declined);
  assert.ok(!run.err.text.includes("Signed contract"));
  assert.doesNotMatch(run.err.text, /The request asks for/);
  assert.deepEqual(run.out, []);
});

test("fidant submit prints the requester's name before the labels on a terminal only, made printable", async (t) => {
  const fields: Field[] = [{ kind: "file", label: "Photo" }];
  for (const isTTY of [true, false]) {
    const run = await submitting(t, undefined, isTTY);
    await offerForm(run, encodeFields(fields, false, false, "Anna\u200b"));
    assert.equal(await run.code, EXIT.declined);
    if (isTTY) {
      assert.ok(
        run.err.text.includes(
          "\r\x1b[KRequest from Anna? (not verified)\n\r\x1b[KThe request asks for: Photo (file)\n",
        ),
      );
    } else {
      assert.doesNotMatch(run.err.text, /Anna|Request from/);
    }
    assert.deepEqual(run.out, [], "never on stdout");
    t.mock.timers.reset();
  }
});

test("fidant submit prints no name when the form has none", async (t) => {
  const run = await submitting(t, undefined, true);
  await offerForm(run, FILE_FORM);
  assert.equal(await run.code, EXIT.declined);
  assert.doesNotMatch(run.err.text, /Request from/);
});

test("fidant submit prints the safety number on stderr when the form asks, terminal or not (0120)", async (t) => {
  for (const isTTY of [false, true]) {
    const run = await submitting(t, undefined, isTTY);
    const peer = await run.f.join(run.linkId, ATTEMPT);
    peer.onOpen?.(
      acceptingChannel(
        run.answer.link.secret,
        ATTEMPT,
        0,
        0,
        "decline",
        undefined,
        encodeFields([{ kind: "file", label: "Signed contract" }], false, true),
      ),
      { ...openInfo(), checkNumber: Promise.resolve("482 913") },
    );
    assert.equal(await run.code, EXIT.declined);
    assert.ok(
      run.err.text.includes(`${isTTY ? "\r\x1b[K" : "\n"}Safety number: 482 913\n`),
      String(isTTY),
    );
    assert.equal(run.err.text.match(/Safety number/g)?.length, 1);
    assert.match(run.err.text, /^Key fingerprint: /, "the fingerprint line stays");
    assert.deepEqual(run.out, [], "never on stdout");
    t.mock.timers.reset();
  }
});

test("fidant submit prints no safety number when the form doesn't ask", async (t) => {
  const run = await submitting(t, undefined, true);
  const peer = await run.f.join(run.linkId, ATTEMPT);
  peer.onOpen?.(
    acceptingChannel(run.answer.link.secret, ATTEMPT, 0, 0, "decline", undefined, FILE_FORM),
    { ...openInfo(), checkNumber: Promise.resolve("482 913") },
  );
  assert.equal(await run.code, EXIT.declined);
  assert.doesNotMatch(run.err.text, /Safety number|482 913/);
});

test("fidant submit --secret fills a one-text form", async (t) => {
  const run = await submitting(t, { texts: [SECRET] }, true);
  await offerForm(run, encodeFields([{ kind: "text", label: "Personnummer" }]));
  assert.equal(await run.code, EXIT.declined);
  assert.ok(run.err.text.includes("\r\x1b[KThe request asks for: Personnummer (text)\n"));
  assertNoSecret(run.err.text);
});

test("fidant submit --secret fills a group form of one text field like any other", async (t) => {
  const run = await submitting(t, { texts: [SECRET] }, true);
  await offerForm(run, encodeFields([{ kind: "text", label: "Lunch order" }], true));
  assert.equal(await run.code, EXIT.declined);
  assert.ok(run.err.text.includes("\r\x1b[KThe request asks for: Lunch order (text)\n"));
  assert.doesNotMatch(run.err.text, /Nothing was sent/);
  assertNoSecret(run.err.text);
});

test("fidant submit sends nothing to a group form's file field over its cap and exits 21", async (t) => {
  // A sparse file: nothing reads it, since nothing is sent.
  const big = join(dir, "big.bin");
  await writeFile(big, "");
  await truncate(big, MAX_GROUP_FILES_BYTES + 1);
  const run = await submitting(t, { paths: [big] });
  await offerForm(run, encodeFields([{ kind: "file", label: "Photo" }], true));
  assert.equal(await run.code, EXIT.failed);
  assert.match(
    run.err.text,
    /group request takes up to 32 MiB.*one person\.\nNothing was sent\.\n$/,
  );
});

test("fidant submit fills a group form's file field within its cap", async (t) => {
  const run = await submitting(t);
  await offerForm(run, encodeFields([{ kind: "file", label: "Photo" }], true));
  assert.equal(await run.code, EXIT.declined);
});

for (const [input, field, said] of [
  [
    undefined,
    { kind: "text", label: "Personnummer" },
    /asks for a text\. Run fidant submit with --secret/,
  ],
  [
    { texts: [SECRET] },
    { kind: "file", label: "Signed contract" },
    /asks for a file\. Run fidant submit with the file/,
  ],
  [
    undefined,
    { kind: "choice", label: "Size", multi: false, options: ["S", "M"] },
    /a pick from a list/,
  ],
  [
    { texts: ["M"] },
    { kind: "choice", label: "Size", multi: true, options: ["S", "M"] },
    /a pick from a list/,
  ],
] satisfies [SenderInput | undefined, Field, RegExp][]) {
  test(`fidant submit ${input ? "--secret" : "<file>"} sends nothing to a ${field.kind} field and exits 21`, async (t) => {
    const run = await submitting(t, input);
    await offerForm(run, encodeFields([field]));
    assert.equal(await run.code, EXIT.failed);
    assert.match(run.err.text, said);
    assert.match(run.err.text, /open the request link in a browser\.\nNothing was sent\.\n$/);
    assert.doesNotMatch(run.err.text, /The request asks for:/);
  });
}

test("fidant submit ends with 21 and says why when the page stops the submission after accepting it (0125)", async (t) => {
  const empty = join(dir, "empty.txt");
  await writeFile(empty, "");
  for (const input of [undefined, { texts: [SECRET] }, { paths: [empty] }]) {
    const run = await submitting(t, input);
    const peer = await run.f.join(run.linkId, ATTEMPT);
    const form = encodeFields([{ kind: input?.texts ? "text" : "file", label: "Photo" }], true);
    peer.onOpen?.(
      acceptingChannel(run.answer.link.secret, ATTEMPT, 0, 0, "stop", undefined, form),
      openInfo(),
    );
    // No timer is ticked and nobody joins again: the stop alone ends the run.
    assert.equal(await run.code, EXIT.failed);
    const host = run.f.sent.findLast((m) => m.t === "host");
    assert.deepEqual(host?.t === "host" && host.links, [], "the link is let go");
    assert.ok(
      run.err.text.endsWith(
        input
          ? "\nThe requester's side stopped the submission before all of it had arrived, most likely because it took too long. Run fidant submit again to retry.\n"
          : "\nThe requester's side stopped the submission before all of it had arrived: it took too long, or the files are larger than they take. If the files may be too large, ask how much they take. Otherwise, run fidant submit again to retry.\n",
      ),
      run.err.text,
    );
    assert.deepEqual(run.out, [], "nothing on stdout");
    if (input?.texts) {
      assertNoSecret(run.err.text);
    }
    t.mock.timers.reset();
  }
});

test("fidant submit says to upgrade for a field kind it doesn't know", async (t) => {
  const run = await submitting(t);
  const form = padJson(
    { group: false, fields: [["date", "Pick a day", "2026-12-08"]] },
    FORM_PADDED_BYTES,
  );
  assert.ok(form);
  await offerForm(run, form);
  assert.equal(await run.code, EXIT.failed);
  assert.match(run.err.text, /This CLI is older than the recipient's page; /);
});

test("fidant submit sends nothing more when a later attempt brings another form", async (t) => {
  const run = await submitting(t, undefined, true);
  const first = await run.f.join(run.linkId, ATTEMPT);
  first.onOpen?.(
    acceptingChannel(run.answer.link.secret, ATTEMPT, 0, 0, "accept", undefined, FILE_FORM),
    openInfo(),
  );
  while (!run.err.text.includes("Sending…")) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  // The page joins again with its attempt, which the CLI ends; the new attempt's form differs.
  run.f.receive({ t: "joined", link: run.linkId, attempt: ATTEMPT, iceServers: [], turn: false });
  const attempt = `${"B".repeat(21)}A`;
  const second = await run.f.join(run.linkId, attempt);
  const other: Field[] = [{ kind: "file", label: "Another contract" }];
  second.onOpen?.(
    acceptingChannel(
      run.answer.link.secret,
      attempt,
      0,
      0,
      "accept",
      undefined,
      encodeFields(other),
    ),
    openInfo(),
  );
  assert.equal(await run.code, EXIT.failed);
  assert.ok(run.err.text.includes(`${FORM_CHANGED}\n`));
  assert.ok(run.err.text.endsWith("Nothing was sent.\n"));
  assert.equal(run.err.text.match(/The request asks for:/g)?.length, 1);
});

const SEVERAL = encodeFields([
  { kind: "text", label: "Code" },
  { kind: "file", label: "Contract" },
  { kind: "file", label: "Photo" },
]);

test("fidant submit fills a form of several fields and prints every label once, in order", async (t) => {
  const paths = [join(dir, "file.txt"), join(dir, "file.txt")];
  const run = await submitting(t, { paths, texts: [SECRET] }, true);
  await offerForm(run, SEVERAL);
  assert.equal(await run.code, EXIT.declined);
  const labels = ["Code (text)", "Contract (file)", "Photo (file)"];
  assert.ok(
    run.err.text.includes(labels.map((l) => `\r\x1b[KThe request asks for: ${l}\n`).join("")),
  );
  assert.equal(run.err.text.match(/The request asks for:/g)?.length, 3);
  assertNoSecret(run.err.text);
});

for (const isTTY of [false, true]) {
  test(`fidant submit refuses a form it has too few files for and exits 21${isTTY ? ", its labels printed first (a terminal)" : ""}`, async (t) => {
    const run = await submitting(t, undefined, isTTY);
    await offerForm(run, SEVERAL);
    assert.equal(await run.code, EXIT.failed);
    assert.match(
      run.err.text,
      /This request asks for 2 files and a text\. .*open the request link in a browser\.\n+Nothing was sent\.\n$/,
    );
    const printed = run.err.text.indexOf("The request asks for: Photo (file)\n");
    assert.equal(printed >= 0, isTTY);
    assert.ok(printed < run.err.text.indexOf("This request asks for"));
    if (!isTTY) {
      assert.doesNotMatch(run.err.text, /Code|Contract|Photo/);
    }
  });
}

/**
 * Runs fidant submit on a terminal where it may ask for picks, with --secret when `fields` has a
 * text, and as many files as it asks for, until the request's link is hosted.
 */
async function typing(
  t: import("node:test").TestContext,
  {
    fields = [{ kind: "text", label: "Code" }] as Field[],
    group = false,
    rawFails = false,
    columns = 80,
    from = "",
    check = false,
  } = {},
) {
  const keys = fakeKeys(rawFails);
  const s = signals();
  const files = fields.filter((f) => f.kind === "file");
  const stdin = keys.stdin as unknown as NodeJS.ReadStream;
  const run = await submitting(
    t,
    { paths: files.map(() => join(dir, "file.txt")) },
    true,
    {
      ...(fields.some((f) => f.kind === "text") && { typed: stdin }),
      pickOn: stdin,
      ...(check && { checkOn: stdin }),
      events: s.events,
      exit: () => assert.fail("no crash"),
    },
    columns,
  );
  // A run that a failed test leaves would keep the process alive.
  t.after(() => s.emitter.emit("SIGINT", "SIGINT"));
  /** Opens attempt `attempt`, whose page sends the form, then declines or accepts the offer. */
  const open = async (
    attempt = ATTEMPT,
    form = fields,
    number?: string,
    asks = number !== undefined,
    answers: "accept" | "decline" = "decline",
  ) => {
    const peer = await run.f.join(run.linkId, attempt);
    peer.onOffer?.();
    const body = encodeFields(form, group, asks, from);
    const channel = acceptingChannel(
      run.answer.link.secret,
      attempt,
      answers === "accept" ? 128 : 0,
      0,
      answers,
      undefined,
      body,
    );
    const send = channel.send.bind(channel) as (data: Uint8Array) => void;
    Object.assign(channel, {
      send(data: Uint8Array) {
        frames += 1;
        send(data);
      },
    });
    peer.onOpen?.(channel, { ...openInfo(), checkNumber: Promise.resolve(number ?? "") });
    return peer;
  };
  let frames = 0;
  /** Waits until --check asks about `number`, and its keys count. */
  const numbered = async (number: string) => {
    await until(() => run.err.text.includes(`Safety number: ${number}\n`));
    t.mock.timers.tick(500);
    await until(() =>
      run.err.text.endsWith("Press y if it is the same number, n if it differs.\n"),
    );
  };
  /** Waits until the prompt is raw, lets its early input's quiet period pass, then until stderr ends with the prompt of `label` or of a choice. */
  const prompted = async (field: string | ChoiceField = "Code") => {
    await until(() => keys.stdin.raw);
    t.mock.timers.tick(QUIET_MS);
    const prompt = typeof field === "string" ? fieldPrompt(field) : pickPrompt(field);
    await until(() => run.err.text.endsWith(prompt));
  };
  /** Types `text`, then lets the prompt's quiet period pass. */
  const type = async (text: string) => {
    keys.type(text);
    await tick();
    t.mock.timers.tick(QUIET_MS);
    await tick();
  };
  /** The terminal is given back and no listener is left. */
  const restored = () => keys.untouched() && s.emitter.eventNames().length === 0;
  const hosted = () => run.f.sent.flatMap((m) => (m.t === "host" ? [m.links] : [])).at(-1);
  return {
    ...run,
    keys,
    signals: s,
    open,
    numbered,
    prompted,
    type,
    restored,
    hosted,
    /** How many frames went out: each connection's INIT, and META once it sends. */
    frames: () => frames,
  };
}

const ONE_FILE: Field[] = [{ kind: "file", label: "Contract" }];

async function until(reached: () => boolean) {
  const deadline = performance.now() + 5000;
  while (!reached()) {
    assert.ok(performance.now() < deadline, "never reached");
    await tick();
  }
}

for (const asks of [true, false]) {
  test(`--check sends only after y, whether or not the form asks to show the number (${asks})`, async (t) => {
    const run = await typing(t, { check: true, fields: ONE_FILE });
    assert.ok(run.keys.untouched(), "no question before the form");
    await run.open(ATTEMPT, undefined, "482 913", asks);
    await until(() => run.err.text.includes("Safety number: 482 913\n"));
    run.keys.type("y");
    await run.numbered("482 913");
    await tick();
    assert.equal(run.frames(), 1, "only INIT: a key typed early is no answer");
    run.keys.type("y");
    assert.equal(await run.code, EXIT.declined);
    assert.equal(run.frames(), 2, "INIT and META");
    assert.equal(run.err.text.match(/Safety number/g)?.length, 1);
    assert.ok(run.restored());
    assert.deepEqual(run.out, []);
  });
}

test("--check ends with exit 1 on n, and sends nothing", async (t) => {
  const run = await typing(t, { check: true, fields: ONE_FILE });
  await run.open(ATTEMPT, undefined, "482 913");
  await run.numbered("482 913");
  run.keys.type("n");
  assert.equal(await run.code, EXIT.error);
  assert.equal(run.frames(), 1, "only INIT");
  assert.match(
    run.err.text,
    /\nThe safety numbers don't match, so nothing was sent\. .*new request link/,
  );
  assert.ok(run.restored());
});

test("--check ends with exit 1 on a group's form, with no question and nothing sent", async (t) => {
  const run = await typing(t, { check: true, group: true });
  await run.open(ATTEMPT, undefined, "482 913", false);
  assert.equal(await run.code, EXIT.error);
  assert.equal(run.frames(), 1, "only INIT");
  assert.doesNotMatch(run.err.text, /482 913|Code: /);
  assert.match(run.err.text, /open to a group.*Ask for a link for one person\.\n$/);
  assert.ok(run.keys.untouched());
});

for (const asks of [true, false]) {
  test(`--check asks before any text, again on each new connection, and no more after y (${asks})`, async (t) => {
    const run = await typing(t, { check: true });
    const first = await run.open(ATTEMPT, undefined, "111 111", asks);
    await run.numbered("111 111");
    first.onClose?.("channel-closed");
    await until(() => run.err.text.includes("The connection ended before you answered.\n"));
    const second = await run.open(ATTEMPT_2, undefined, "222 222", asks);
    await run.numbered("222 222");
    assert.ok(!run.err.text.includes(fieldPrompt("Code")), "no text is asked for yet");
    run.keys.type("y");
    await run.prompted();
    second.onClose?.("channel-closed");
    await run.open(`${"C".repeat(21)}A`, undefined, "333 333", asks);
    await run.type("hunter2\r");
    assert.equal(await run.code, EXIT.declined);
    assert.equal(run.err.text.match(/Press y/g)?.length, 2, "a match holds for the link");
    // The requester may still be asked about it, and then needs it read out.
    assert.equal(run.err.text.includes("Safety number: 333 333\n"), asks);
    assert.ok(run.restored());
  });
}

const NO_MORE = "No more safety numbers: ";

for (const asks of [true, false]) {
  test(`after y the run goes on past its fifth connection, and says once why no number shows if the form asks (${asks})`, async (t) => {
    const run = await typing(t, { check: true });
    const attempt = (n: number) => `${String(n).padStart(21, "D")}A`;
    let peer = await run.open(attempt(1), undefined, "100 001", asks);
    await run.numbered("100 001");
    run.keys.type("y");
    await run.prompted();
    for (let n = 2; n <= 7; n++) {
      peer.onClose?.("channel-closed");
      peer = await run.open(attempt(n), undefined, `100 00${n}`, asks);
      // The form comes in the meantime.
      await until(() => !asks || n > 5 || run.err.text.includes(`Safety number: 100 00${n}\n`));
      await turns(50);
      t.mock.timers.tick(TAKE_MS - 1);
      assert.ok(n > 6 || !run.err.text.includes(NO_MORE), "not at once");
      t.mock.timers.tick(1);
    }
    if (asks) {
      await until(() => {
        t.mock.timers.tick(TAKE_MS);
        return run.err.text.includes(NO_MORE);
      });
    }
    await run.type("hunter2\r");
    assert.equal(await run.code, EXIT.declined);
    assert.equal(run.err.text.match(/Safety number: /g)?.length, asks ? 5 : 1);
    assert.equal(run.err.text.split(NO_MORE).length - 1, asks ? 1 : 0);
  });
}

test("a taken file that goes on past the fifth connection says nothing about safety numbers", async (t) => {
  const run = await typing(t, { fields: ONE_FILE });
  for (let n = 1; n <= 7; n++) {
    const before = run.frames();
    const attempt = `${String(n).padStart(21, "D")}A`;
    const peer = await run.open(attempt, undefined, `100 00${n}`, true, "accept");
    // INIT, META and, once it was taken, CHUNK.
    await until(() => run.frames() >= before + 3);
    assert.ok(!run.err.text.includes(NO_MORE), "not before the page could take it");
    t.mock.timers.tick(TAKE_MS);
    if (n < 7) {
      peer.onClose?.("channel-closed");
    }
  }
  assert.equal(run.err.text.match(/Safety number: /g)?.length, 5);
  assert.ok(!run.err.text.includes(NO_MORE));
});

test("--check stops --wait while it asks, and the fifth connection's end sends nothing", async (t) => {
  const run = await typing(t, { check: true, fields: ONE_FILE });
  for (const [i, letter] of ["A", "B", "C", "D", "E"].entries()) {
    const peer = await run.open(`${letter.repeat(21)}A`, undefined, `111 11${i}`);
    await run.numbered(`111 11${i}`);
    t.mock.timers.tick(WAIT_MS * 3);
    await tick();
    assert.equal(run.f.closes(), 0, "still asking");
    peer.onClose?.("channel-closed");
    await until(() => !run.keys.stdin.raw);
  }
  assert.equal(await run.code, EXIT.failed);
  assert.equal(run.frames(), 5, "one INIT each");
  assert.match(run.err.text, /ended 5 times, so this run makes no more\./);
});

for (const how of ["\x03", "SIGTERM"]) {
  test(`${JSON.stringify(how)} at --check's question gives the terminal back and says nothing more`, async (t) => {
    const run = await typing(t, { check: true, fields: ONE_FILE });
    await run.open(ATTEMPT, undefined, "482 913");
    await run.numbered("482 913");
    const before = run.err.text;
    if (how === "SIGTERM") {
      run.signals.emitter.emit(how, how);
    } else {
      run.keys.type(how);
    }
    assert.equal(await run.code, how === "SIGTERM" ? 143 : 130);
    assert.equal(run.err.text, before);
    assert.equal(run.frames(), 1, "only INIT");
    assert.ok(run.restored());
  });
}

test("--check on a terminal that won't go into raw mode sends nothing and exits 1", async (t) => {
  const run = await typing(t, { check: true, fields: ONE_FILE, rawFails: true });
  await run.open(ATTEMPT, undefined, "482 913");
  assert.equal(await run.code, EXIT.error);
  assert.equal(run.frames(), 1, "only INIT");
  assert.match(run.err.text, /so the safety number can't be confirmed\.\n$/);
});

/** What the prompt writes as it gives the terminal back. */
const PASTE_OFF = "\x1b[?2004l";
const ATTEMPT_2 = `${"B".repeat(21)}A`;

test("fidant submit --secret asks for each text under its label, in order, and shows nothing typed", async (t) => {
  const run = await typing(t, {
    fields: [
      { kind: "text", label: "Code" },
      { kind: "file", label: "Contract" },
      { kind: "text", label: "PIN" },
    ],
  });
  assert.ok(run.keys.untouched(), "no prompt before the form");
  await run.open();
  await run.prompted("Code");
  assert.ok(!run.err.text.includes(fieldPrompt("PIN")));
  await run.type(`${SECRET}\r`);
  await run.prompted("PIN");
  await run.type("314159\r");
  assert.equal(await run.code, EXIT.declined);
  assertNoSecret(run.err.text);
  assert.ok(!run.err.text.includes("314159"));
  assert.match(run.err.text, /The recipient declined the transfer\.\n$/);
  assert.ok(run.restored());
  assert.deepEqual(run.out, []);
});

test("a drop while a text is typed keeps the prompt and what was typed, its lines above the prompt", async (t) => {
  const run = await typing(t);
  const first = await run.open();
  await run.prompted();
  run.keys.type("hunt");
  first.onClose?.("channel-closed");
  const redrawn = (line: string) => `${ERASE_LINE}${line}\n${fieldPrompt("Code")}`;
  assert.ok(
    run.err.text.endsWith(redrawn("The recipient: the connection closed (channel-closed).")),
  );
  await run.open(ATTEMPT_2, undefined, "482 913");
  await until(() => run.err.text.includes("482 913"));
  assert.ok(run.err.text.endsWith(redrawn("Safety number: 482 913")));
  const shown = run.err.text.split(fieldPrompt("Code")).length;
  await run.type("er2\r");
  assert.equal(await run.code, EXIT.declined);
  assert.equal(run.err.text.split(fieldPrompt("Code")).length, shown, "asked once");
  assertNoSecret(run.err.text);
  assert.ok(run.restored());
});

test("a status line between Enter and the prompt's end draws no prompt again", async (t) => {
  const run = await typing(t);
  const peer = await run.open();
  await run.prompted();
  run.keys.type("hunter2\r");
  peer.onClose?.("channel-closed");
  assert.ok(run.err.text.endsWith("the connection closed (channel-closed).\n"));
  await run.type("");
  run.signals.emitter.emit("SIGTERM", "SIGTERM");
  assert.equal(await run.code, 143);
});

test("another form while a text is typed closes the prompt, sends nothing and exits 21", async (t) => {
  const run = await typing(t);
  const first = await run.open();
  await run.prompted();
  run.keys.type("hunt");
  first.onClose?.("channel-closed");
  await run.open(ATTEMPT_2, [{ kind: "text", label: "Other" }]);
  await until(() => run.err.text.includes(FORM_CHANGED));
  await until(() => run.f.closes() === 1);
  await run.type("er2\r");
  assert.equal(await run.code, EXIT.failed);
  assert.ok(run.restored(), "the terminal is given back before the run ends");
  assert.ok(run.err.text.endsWith(`\r\n${PASTE_OFF}Nothing was sent.\n`));
  assert.ok(!run.err.text.includes("Other"));
});

test("another form once a group's link is hosted again sends nothing and exits 21", async (t) => {
  const run = await typing(t, { group: true });
  await run.open();
  await run.prompted();
  await run.type("hunter2\r");
  await run.open(ATTEMPT_2, [{ kind: "text", label: "Other" }]);
  assert.equal(await run.code, EXIT.failed);
  assert.ok(run.err.text.endsWith(`${FORM_CHANGED}\nNothing was sent.\n`));
  assert.ok(run.restored());
});

for (const group of [false, true]) {
  test(`--wait stops while a text is typed, then gets a full window${group ? ", on a group's link hosted again too" : ""}`, async (t) => {
    const run = await typing(t, { group });
    t.mock.timers.tick(WAIT_MS - 1);
    const peer = await run.open();
    await run.prompted();
    if (group) {
      assert.deepEqual(run.hosted(), []);
    } else {
      // Waiting for the page again, which --wait would time.
      peer.onClose?.("channel-closed");
    }
    t.mock.timers.tick(WAIT_MS * 3);
    await run.type("hunter2\r");
    assert.deepEqual(run.hosted(), [run.linkId]);
    t.mock.timers.tick(WAIT_MS - 1);
    await tick();
    assert.equal(run.f.closes(), 0, "still waiting");
    t.mock.timers.tick(1);
    assert.equal(await run.code, EXIT.timeout);
    assert.ok(run.restored());
  });
}

for (const [how, exit] of [
  ["\x03", 130],
  ["\x04", EXIT.error],
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129],
] as const) {
  test(`${JSON.stringify(how)} at a prompt gives the terminal back, closes the socket and exits ${exit}`, async (t) => {
    const run = await typing(t, { group: true });
    await run.open();
    await run.prompted();
    if (how.startsWith("SIG")) {
      run.keys.type("hunt");
      run.signals.emitter.emit(how, how);
      await run.type("er2\r");
    } else {
      await run.type(how);
    }
    assert.equal(await run.code, exit);
    assert.ok(run.restored());
    assert.equal(run.f.closes(), 1);
    assert.deepEqual(run.hosted(), [], "a group's link is not hosted again");
    assert.ok(run.err.text.endsWith(`${fieldPrompt("Code")}\r\n${PASTE_OFF}`), "no outcome line");
  });
}

test("a signal between Enter and the prompt's end sends nothing and exits with its code", async (t) => {
  const run = await typing(t, { group: true });
  await run.open();
  await run.prompted();
  run.keys.type("hunter2\r");
  run.signals.emitter.emit("SIGTERM", "SIGTERM");
  await run.type("");
  assert.equal(await run.code, 143);
  assert.ok(run.restored());
  assert.deepEqual(run.hosted(), []);
});

test("a terminal that won't go into raw mode at a prompt ends the run with exit 1", async (t) => {
  const run = await typing(t, { rawFails: true });
  await run.open();
  assert.equal(await run.code, EXIT.error);
  assert.ok(run.err.text.endsWith("The terminal can't be read, so nothing was sent.\n"));
  assert.ok(!run.err.text.includes(fieldPrompt("Code")));
  assert.ok(run.restored());
});

test("a second signal of the same kind while a prompt closes is still handled, not left to the default", async (t) => {
  const run = await typing(t, { group: true });
  await run.open();
  await run.prompted();
  run.signals.emitter.emit("SIGINT", "SIGINT");
  // A real second SIGINT would kill the process with the terminal raw if nothing listened.
  assert.equal(run.signals.emitter.listenerCount("SIGINT"), 1);
  run.signals.emitter.emit("SIGINT", "SIGINT");
  await run.type("");
  assert.equal(await run.code, 130);
  assert.ok(run.restored());
  assert.equal(run.f.closes(), 1);
});

test("keys typed while the form is awaited never become the first answer, nor draw a prompt early", async (t) => {
  const run = await typing(t, {
    fields: [
      { kind: "text", label: "Code" },
      { kind: "text", label: "PIN" },
    ],
  });
  const peer = await run.open();
  await until(() => run.keys.stdin.raw);
  // The backlog of what was typed before the prompt, Enter included.
  run.keys.type("early\r");
  peer.onClose?.("channel-closed");
  assert.ok(!run.err.text.includes(fieldPrompt("Code")), "a status line draws no prompt yet");
  assert.ok(!run.err.text.includes("(not shown"));
  t.mock.timers.tick(QUIET_MS);
  await until(() => run.err.text.endsWith(fieldPrompt("Code")));
  await run.type("first\r");
  await run.prompted("PIN");
  await run.type("second\r");
  await run.open(ATTEMPT_2);
  assert.equal(await run.code, EXIT.declined);
  // The answers are what was typed at the prompts: "early" would have made the first.
  assert.ok(!run.err.text.includes("early"));
  assert.ok(run.restored());
});

test("Ctrl-C while early keys are dropped cancels the run with exit 130", async (t) => {
  const run = await typing(t);
  await run.open();
  await until(() => run.keys.stdin.raw);
  run.keys.type("early\x03");
  await run.type("");
  assert.equal(await run.code, 130);
  assert.ok(run.restored());
  assert.equal(run.f.closes(), 1);
  assert.ok(!run.err.text.includes(fieldPrompt("Code")));
});

test("a signal while early keys are dropped ends the run with its code and no prompt", async (t) => {
  const run = await typing(t);
  await run.open();
  await until(() => run.keys.stdin.raw);
  run.keys.type("early");
  run.signals.emitter.emit("SIGTERM", "SIGTERM");
  await run.type("");
  assert.equal(await run.code, 143);
  assert.ok(run.restored());
  assert.ok(!run.err.text.includes(fieldPrompt("Code")));
});

const LUNCH: ChoiceField = {
  kind: "choice",
  label: "Lunch",
  multi: false,
  options: ["Soup", "Salad"],
};
const DAYS: ChoiceField = {
  kind: "choice",
  label: "Days",
  multi: true,
  options: ["Mon", "Tue", "Wed"],
};
const PASTE_ON = "\x1b[?2004h";
const CLOSED = "The recipient: the connection closed (channel-closed).";

/** Opens an attempt whose page takes what is offered, and gives the text of its one CHUNK. */
async function taking(run: Awaited<ReturnType<typeof submitting>>, fields: Field[]) {
  const peer = await run.f.join(run.linkId, ATTEMPT);
  const { secret } = run.answer.link;
  const channel = acceptingChannel(
    secret,
    ATTEMPT,
    128,
    0,
    "accept",
    undefined,
    encodeFields(fields),
  );
  const frames: Uint8Array[] = [];
  const send = channel.send.bind(channel) as (data: Uint8Array) => void;
  Object.assign(channel, {
    send(data: Uint8Array) {
      frames.push(data.slice());
      send(data);
    },
  });
  peer.onOpen?.(channel, openInfo("direct", 65536));
  const content = async () => {
    // INIT, META, the one CHUNK and END.
    await until(() => frames.length === 4);
    const [init, ...rest] = frames as [Uint8Array, ...Uint8Array[]];
    const reader = new FrameReader(await deriveFileKey(secret, decodeInit(init), ATTEMPT), "s");
    for (const frame of rest) {
      const { kind, body } = await reader.decrypt(frame);
      if (kind === SenderKind.CHUNK) {
        return new TextDecoder().decode(body);
      }
    }
    return assert.fail("no CHUNK");
  };
  return { peer, frames, content };
}

test("fidant submit asks for texts and picks in the form's order, explains a bad entry, and sends the answers", async (t) => {
  const fields: Field[] = [
    LUNCH,
    { kind: "text", label: "Code" },
    { kind: "file", label: "Contract" },
    DAYS,
  ];
  const run = await typing(t, { fields });
  const { frames, content } = await taking(run, fields);
  await run.prompted(LUNCH);
  assert.ok(
    run.err.text.endsWith(
      `The request asks for: Days (choice)\n${pickList(LUNCH)}${PASTE_ON}${pickPrompt(LUNCH)}`,
    ),
    "the list goes right above its prompt, with its line breaks",
  );
  await run.type("x9\r");
  assert.ok(
    run.err.text.endsWith(
      `${pickPrompt(LUNCH)}9\r\nThat isn't on the list. Type a number from 1 to 2.\r\n${pickPrompt(LUNCH)}`,
    ),
  );
  await run.type("2\r");
  await run.prompted("Code");
  await run.type("hunter2\r");
  await run.prompted(DAYS);
  assert.equal(frames.length, 1, "only INIT before the last answer");
  await run.type("3 1\r");
  assert.match(await content(), /Saladhunter2helloMon\nWed/);
  assert.equal(run.err.text.split(pickList(LUNCH)).length, 2, "the list is drawn once");
  assertNoSecret(run.err.text);
  run.signals.emitter.emit("SIGTERM", "SIGTERM");
  assert.equal(await run.code, 143);
  assertNoSecret(run.err.text);
  assert.ok(run.restored());
  assert.deepEqual(run.out, []);
});

for (const field of [{ kind: "text", label: "Code" }, LUNCH] as const) {
  test(`the requester's name comes before the prompt for a ${field.kind}, and not again on a later attempt`, async (t) => {
    const run = await typing(t, { fields: [field], from: "Anna" });
    const named = "Request from Anna (not verified)\n";
    const first = await run.open();
    const label = field.kind === "text" ? field.label : field;
    await run.prompted(label);
    const prompt = typeof label === "string" ? fieldPrompt(label) : pickPrompt(label);
    assert.ok(run.err.text.includes(named));
    assert.ok(run.err.text.indexOf(named) < run.err.text.indexOf(prompt));
    first.onClose?.("channel-closed");
    await run.open(ATTEMPT_2);
    await run.type("1\r");
    assert.equal(await run.code, EXIT.declined);
    assert.equal(run.err.text.split(named).length, 2, "printed once");
  });
}

test("a status line while a pick is typed goes above the question's prompt and the digits typed, over every row they take", async (t) => {
  const columns = 20;
  const run = await typing(t, { fields: [DAYS], columns });
  const first = await run.open();
  await run.prompted(DAYS);
  run.keys.type("1 23");
  run.keys.type("\x7f");
  const open = `${pickPrompt(DAYS)}1 2`;
  assert.ok(open.length > columns);
  const redrawn = (line: string) => `${eraseDrawn(open, columns)}${line}\n${open}`;
  first.onClose?.("channel-closed");
  assert.ok(run.err.text.endsWith(redrawn(CLOSED)));
  await run.open(ATTEMPT_2, undefined, "482 913");
  await until(() => run.err.text.includes("482 913"));
  assert.ok(run.err.text.endsWith(redrawn("Safety number: 482 913")));
  await run.type("\r");
  assert.equal(await run.code, EXIT.declined);
  assert.equal(run.err.text.split(pickList(DAYS)).length, 2, "asked once");
  assert.ok(
    run.err.text.endsWith(`\r\n${PASTE_OFF}The recipient declined the transfer.\n`),
    "no blank line",
  );
  assert.ok(run.restored());
});

test("a status line before a question's prompt parts it from nothing, and keys typed early are no pick", async (t) => {
  const run = await typing(t, { fields: [LUNCH] });
  const peer = await run.open();
  await until(() => run.keys.stdin.raw);
  run.keys.type("1\r");
  peer.onClose?.("channel-closed");
  assert.ok(run.err.text.endsWith(`Lunch (choice)\n${CLOSED}\n`));
  t.mock.timers.tick(QUIET_MS);
  await until(() =>
    run.err.text.endsWith(
      `${CLOSED}\n${pickList(LUNCH)}${DROPPED}\r\n${PASTE_ON}${pickPrompt(LUNCH)}`,
    ),
  );
  await run.type("\x03");
  assert.equal(await run.code, 130);
});

for (const [how, exit] of [
  ["\x03", 130],
  ["\x04", EXIT.error],
  ["SIGTERM", 143],
] as const) {
  test(`${JSON.stringify(how)} at a question gives the terminal back, sends nothing and exits ${exit}`, async (t) => {
    const run = await typing(t, { fields: [LUNCH, DAYS], group: true });
    await run.open();
    await run.prompted(LUNCH);
    if (how === "SIGTERM") {
      run.keys.type("1");
      run.signals.emitter.emit(how, how);
      await run.type("\r");
    } else {
      await run.type(how);
    }
    assert.equal(await run.code, exit);
    assert.ok(run.restored());
    assert.equal(run.f.closes(), 1);
    assert.deepEqual(run.hosted(), [], "a group's link is not hosted again");
    assert.ok(run.err.text.endsWith(`\r\n${PASTE_OFF}`), "no outcome line");
    assert.ok(!run.err.text.includes(pickList(DAYS)));
  });
}

test("a terminal that won't go into raw mode at a question ends the run with exit 1", async (t) => {
  const run = await typing(t, { fields: [LUNCH], rawFails: true });
  await run.open();
  assert.equal(await run.code, EXIT.error);
  assert.ok(run.err.text.endsWith("The terminal can't be read, so nothing was sent.\n"));
  assert.ok(!run.err.text.includes("Soup"));
  assert.ok(run.restored());
});

test("a run that could ask for picks is still about the file, with its progress, when the form has none", async (t) => {
  const fields: Field[] = [{ kind: "file", label: "Contract" }];
  const run = await typing(t, { fields });
  const { peer } = await taking(run, fields);
  await until(() => run.err.text.includes("\rSent 5 B of 5 B (100%)\x1b[K"));
  peer.onClose?.("channel-closed");
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
  assert.match(
    run.err.text,
    /\n\nThe connection was lost while the file was on its way, and it wasn't confirmed as delivered in time\. It may have arrived, so ask them before you send it again\.\n$/,
  );
  assert.ok(run.restored(), "stdin is never touched");
});

test("a run with picks says transfer, shows no progress and ends on no blank line", async (t) => {
  const fields: Field[] = [LUNCH, { kind: "file", label: "Contract" }];
  const run = await submitting(
    t,
    { paths: [join(dir, "file.txt")], picks: ["Salad"] },
    true,
    // Given picks are never asked for, whatever the caller says.
    { pickOn: fakeKeys().stdin as unknown as NodeJS.ReadStream },
  );
  const { peer, content } = await taking(run, fields);
  assert.match(await content(), /Saladhello/);
  // Time for the progress the CHUNK would make.
  const settled = performance.now() + 200;
  await until(() => performance.now() > settled);
  peer.onClose?.("channel-closed");
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
  assert.doesNotMatch(run.err.text, /Sent \d|\d+%|Salad|Soup/);
  assert.match(
    run.err.text,
    /[^\n]\nThe connection was lost while the transfer was on its way, and it wasn't confirmed as delivered in time\. It may have arrived, so ask them before you send it again\.\n$/,
  );
});

test("picks that don't fit exit 21, with no label, option or pick on a stderr that isn't a terminal", async (t) => {
  for (const [input, said] of [
    [{}, /a pick from a list\. Run fidant submit with --pick "<option>"/],
    [{ picks: ["Salad", "Soup"] }, /a pick from a list\. Run fidant submit with/],
    [{ picks: ["Pizza"] }, /The first --pick isn't the exact text of an option there\./],
    [{ picks: ["Soup\nSalad"] }, /The first --pick has several lines/],
    [{ picks: ["Salad"], paths: [join(dir, "file.txt")] }, /a pick from a list\. Run/],
  ] satisfies [SenderInput, RegExp][]) {
    const run = await submitting(t, input);
    await offerForm(run, encodeFields([LUNCH]));
    assert.equal(await run.code, EXIT.failed);
    assert.match(run.err.text, said);
    assert.match(run.err.text, /[^\n]\nNothing was sent\.\n$/);
    assert.doesNotMatch(run.err.text, /Lunch|Soup|Salad|Pizza|file\.txt/);
    assert.deepEqual(run.out, []);
    t.mock.timers.reset();
  }
});

test("a file given beside a pick that went away since it was checked isn't named", async () => {
  let err = "";
  const code = await runSend({
    paths: [join(dir, "and")],
    picks: ["Soup"],
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
    relayUrls: undefined,
    waitMs: WAIT_MS,
    sender: fakes().seams,
    io: {
      out() {},
      err: {
        write(text) {
          err += text;
        },
      },
    },
  });
  assert.equal(code, EXIT.error);
  assert.equal(err, "Could not start sending: no such file or directory (ENOENT)\n");
});
