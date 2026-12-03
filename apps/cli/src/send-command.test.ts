import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { parseRecipientLocation } from "@fidant/transfer/link";
import { EXIT } from "./exit-codes.ts";
import { upgradeHow } from "./install.ts";
import type { SendOutcome } from "./send.ts";
import { exitCodeFor, runSend, UNSENDABLE } from "./send-command.ts";
import type { SenderInput } from "./sender.ts";
import { acceptingChannel, fakes, openInfo, silentChannel } from "./sender-fakes.ts";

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
