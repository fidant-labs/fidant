import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { parseRecipientLocation } from "@fidant/transfer/link";
import { acceptingChannel, fakes, openInfo, silentChannel } from "@fidant/transfer/sender-fakes";
import { EXIT } from "./exit-codes.ts";
import { upgradeHow } from "./install.ts";
import type { SendOutcome } from "./send.ts";
import { combinedExitCode, exitCodeFor, runSend, UNSENDABLE } from "./send-command.ts";
import type { SenderInput } from "./sender.ts";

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
      path: join(dir, "file.txt"),
      origin: "https://fidant.test",
      signalingUrl: "wss://fidant.test/signal",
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

/** Runs the command on the fakes until the link is out, then joins it once. */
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
    const run = await joined({ text: SECRET }, isTTY);
    run.peer.onOpen?.(silentChannel(), openInfo("direct", 16384));
    assert.equal(await run.code, EXIT.failed);
    assert.equal(
      UNSENDABLE,
      "The secret wasn't sent, because its length would have shown on this connection.",
    );
    assert.ok(run.err.text.endsWith(`${UNSENDABLE}\n`));
    assert.equal(run.out.length, 1);
    assertNoSecret(run.err.text);
  });

  test(`a declined secret says the secret, with no progress${isTTY ? " (a terminal)" : ""}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const run = await joined({ text: SECRET }, isTTY);
    run.peer.onOpen?.(acceptingChannel(run.secret, ATTEMPT, 0, 0, "decline"), openInfo());
    assert.equal(await run.code, EXIT.declined);
    assert.match(run.err.text, /The recipient declined the secret\.\n$/);
    assertNoSecret(run.err.text);
  });
}

test("a declined file still says the file", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ path: join(dir, "file.txt") }, false);
  run.peer.onOpen?.(acceptingChannel(run.secret, ATTEMPT, 0, 0, "decline"), openInfo());
  assert.equal(await run.code, EXIT.declined);
  assert.match(run.err.text, /The recipient declined the file\.\n$/);
});

test("a secret nobody takes says the secret", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ text: SECRET }, true);
  run.peer.onClose?.("channel-closed");
  t.mock.timers.tick(WAIT_MS);
  assert.equal(await run.code, EXIT.timeout);
  assert.match(run.err.text, /Nobody took the secret in time\.\n$/);
  assertNoSecret(run.err.text);
});

test("each ending without the menu has its own exit code (0057)", () => {
  const codes: Record<SendOutcome, number> = {
    delivered: 0,
    declined: 20,
    mismatch: 21,
    unsendable: 21,
    outdated: 21,
    "peer-outdated": 21,
    failed: 21,
    timeout: 124,
  };
  for (const [outcome, code] of Object.entries(codes)) {
    assert.equal(exitCodeFor(outcome as SendOutcome), code, outcome);
  }
});

test("a recipient page on an older frame version exits 21 and asks them to reload", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ path: join(dir, "file.txt") }, false);
  run.peer.onClose?.("peer-outdated", "", undefined);
  assert.equal(await run.code, EXIT.failed);
  assert.match(run.err.text, /The recipient's page is older; they should reload it\.\n$/);
  assert.equal(run.out.length, 1, "stdout holds only the link");
});

test("a command older than the recipient's page exits 21 and names its upgrade", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ path: join(dir, "file.txt") }, false, upgradeHow("brew"));
  run.peer.onClose?.("outdated", "", undefined);
  assert.equal(await run.code, EXIT.failed);
  assert.ok(
    run.err.text.endsWith(
      "This command is older than the recipient's page; upgrade it with brew upgrade fidant.\n",
    ),
  );
  assert.equal(run.out.length, 1, "stdout holds only the link");
});

test("without an upgrade given, the hint is for how this copy was installed (a checkout here)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await joined({ path: join(dir, "file.txt") }, false);
  run.peer.onClose?.("outdated", "", undefined);
  assert.equal(await run.code, EXIT.failed);
  assert.ok(
    run.err.text.endsWith(
      "This command is older than the recipient's page; update its checkout with git pull and pnpm install.\n",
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

/** Runs the command with --to names on the fakes until every link is out. */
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
    const run = await named({ path: join(dir, "file.txt") }, ["Anna", "Build box"], isTTY);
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
    assert.ok(run.err.text.endsWith("Build box: nobody took the file in time.\n"));
    assert.ok(!run.err.text.includes("\r"), "named progress is never one rewritten line");
    assert.doesNotMatch(run.err.text, /^The recipient|^Delivered|^Nobody/m, "no unnamed end line");
    assertNoLinks(run.err.text, run.links);
  });
}

test("a frame version mismatch ends a named recipient with the menu's words after its name", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await named(
    { path: join(dir, "file.txt") },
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
      "Anna: this command is older than the recipient's page; upgrade it with brew upgrade fidant.\n",
    ),
  );
  assert.ok(run.err.text.includes("Bo: the recipient's page is older; they should reload it.\n"));
  assert.equal(run.out.length, 2, "stdout holds only the two lines");
  assertNoLinks(run.err.text, run.links);
});

test("one --to name prints one name<TAB>link line and ends with its own code", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const run = await named({ path: join(dir, "file.txt") }, ["Anna"], false);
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
  const run = await named({ text: SECRET }, ["Anna", "Bo"], true);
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
  const events = emitter as unknown as Pick<NodeJS.Process, "once" | "off">;
  const listening = () =>
    ["SIGHUP", "SIGINT", "SIGTERM"].reduce((n, signal) => n + emitter.listenerCount(signal), 0);
  return { emitter, events, listening };
}

/** Runs the command on the fakes with `events` until the link is out. */
async function linkedWith(events: Pick<NodeJS.Process, "once" | "off">) {
  const f = fakes();
  const out: string[] = [];
  const err = { text: "" };
  let printed: () => void = () => {};
  const linked = new Promise<void>((resolve) => {
    printed = resolve;
  });
  const code = runSend({
    path: join(dir, "file.txt"),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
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
    path: join(dir, "file.txt"),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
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
    path: join(dir, "file.txt"),
    origin: "https://fidant.test",
    signalingUrl: "wss://fidant.test/signal",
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
