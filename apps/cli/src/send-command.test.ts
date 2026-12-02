import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { parseRecipientLocation } from "@fidant/transfer/link";
import { runSend } from "./send-command.ts";
import { fakes } from "./sender-fakes.ts";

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
    assert.equal(await code, 1);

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
