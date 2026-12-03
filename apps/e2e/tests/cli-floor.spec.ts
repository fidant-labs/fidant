import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Command, commandUpgradeHow, startCommand } from "../src/command.ts";
import { expect, type Leaks, test } from "../src/fixtures.ts";
import type { SeededRandom } from "../src/leaks/canary.ts";
import { commandOutputCaptures } from "../src/leaks/captures.ts";
import type { ObservationRecord } from "../src/observations.ts";
import { makeFile } from "../src/transfer.ts";

// The `fidant` command reads its version floor from the origin's /command.json before it opens a
// socket, listens or prompts for a secret (decision 0055). The stack serves the floor that its
// own build publishes, so here the recording proxy answers /command.json itself. With a floor
// above every version the command stops with the fixed text and asks for nothing else; with a
// newer `current` it prints one notice line and goes on; with a body it can't use it goes on
// silently and prints nothing of the body.

const cli = JSON.parse(
  await readFile(new URL("../../cli/package.json", import.meta.url), "utf8"),
) as { version: string };
const sends = ["host", "relay", "refuse", "path"] as const;
const above = '{"minimum":"999.0.0","current":"999.0.0"}';

/** The URLs the proxy recorded, each once, in order. */
const urlsOf = (records: readonly ObservationRecord[]) => [
  ...new Set(records.map((record) => record.url)),
];

/** Writes a watched canary file to a new directory; `done` removes the directory. */
async function fileOnDisk(leaks: Leaks, canary: SeededRandom) {
  const file = makeFile(leaks, canary, 10_001);
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const path = join(dir, file.name);
  await writeFile(path, file.bytes);
  return { path, done: () => rm(dir, { recursive: true, force: true }) };
}

// Each way of sending: a file with -y, a piped secret, and the handoff to the send page.
const stops = [
  { what: "a file with -y", args: [] as string[], yes: true, secret: false },
  { what: "a piped secret", args: [] as string[], yes: true, secret: true },
  { what: "--browser", args: ["--browser", "--no-open"], yes: false, secret: false },
];

for (const { what, args, yes, secret } of stops) {
  test(`the fidant command below the floor stops before it connects: ${what}`, async ({
    leaks,
    canary,
    observed,
    recordingProxy,
  }) => {
    const disk = secret ? undefined : await fileOnDisk(leaks, canary);
    let command: Command | undefined;
    try {
      const proxy = await recordingProxy("command", { sends, answers: { "/command.json": above } });
      command = startCommand(proxy.origin, proxy.cert, disk?.path ?? "--secret", {
        args,
        yes,
        ...(secret && { stdin: "a secret that never leaves\n" }),
      });
      // It exits before it prints any link or address.
      command.link.catch(() => {});
      const ended = await command.exited;
      expect(ended.code, ended.stderr).toBe(1);
      expect(ended.stdout).toBe("");
      expect(ended.stderr).toBe(
        `fidant: this is fidant ${cli.version}, and ${proxy.origin} needs 999.0.0 or later. To keep using it, ${commandUpgradeHow()}.\n`,
      );
      // The floor check is all it asked for: no /signals.json, no /signal, nothing else.
      const floor = `${proxy.origin}/command.json`;
      const records = await observed("command").records();
      expect(urlsOf(records)).toEqual([floor]);
      expect(records.map((record) => record.type)).toEqual(["request", "response"]);
    } finally {
      if (command) {
        command.child.kill();
        leaks.capture(commandOutputCaptures("command", await command.exited));
      }
      await disk?.done();
    }
  });
}

/** The fixtures `sendWith` needs. */
interface SendFixtures {
  leaks: Leaks;
  canary: SeededRandom;
  recordingProxy: (
    name: string,
    options: { sends: typeof sends; answers: Record<string, string> },
  ) => Promise<{ origin: string; cert: string }>;
}

/**
 * Runs `fidant -y` on a watched file through a proxy that answers /command.json with `body`, until
 * it prints its link, then ends it. Gives the proxy's origin, the link and the command's output.
 */
async function sendWith(body: string, { leaks, canary, recordingProxy }: SendFixtures) {
  const disk = await fileOnDisk(leaks, canary);
  let command: Command | undefined;
  let printed: string | undefined;
  try {
    const proxy = await recordingProxy("command", { sends, answers: { "/command.json": body } });
    command = startCommand(proxy.origin, proxy.cert, disk.path);
    printed = await command.link;
    leaks.watchKey("link secret from the command", new URL(printed).hash.slice(1));
    command.child.kill();
    return { origin: proxy.origin, printed, ended: await command.exited };
  } finally {
    if (command) {
      command.child.kill();
      leaks.capture(commandOutputCaptures("command", await command.exited, printed));
    }
    await disk.done();
  }
}

// Raw escapes and invalid JSON; an escape where a version goes, which is invalid JSON too, as a
// raw control character in a string; and escapes written as JSON's \u001b, which parse.
const unusable = [
  { what: "escapes in invalid JSON", body: "\x1b]0;pwned\x07{" },
  { what: "a raw escape as the minimum", body: '{"minimum":"\x1b[31m","current":"1.0.0"}' },
  {
    what: "JSON escapes as versions",
    body: '{"minimum":"\\u001b[31m","current":"\\u001b]0;pwned\\u0007"}',
  },
];

for (const { what, body } of unusable) {
  test(`the fidant command goes on silently past a floor of ${what}`, async ({
    leaks,
    canary,
    observed,
    recordingProxy,
  }) => {
    const { origin, ended } = await sendWith(body, { leaks, canary, recordingProxy });
    const urls = urlsOf(await observed("command").records());
    expect(urls).toContain(`${origin}/command.json`);
    expect(urls).toContain(`${origin}/signals.json`);
    // Nothing of the body, and no notice or stop.
    expect(ended.stderr).not.toContain("\x1b");
    expect(ended.stderr).not.toContain("pwned");
    expect(ended.stderr).not.toContain("fidant:");
  });
}

test("the fidant command behind the newest prints one notice, then its link", async ({
  leaks,
  canary,
  recordingProxy,
}) => {
  const { printed, ended } = await sendWith('{"minimum":"0.0.0","current":"999.0.0"}', {
    leaks,
    canary,
    recordingProxy,
  });
  expect(ended.stdout.trim()).toBe(printed);
  const notice = `fidant: a newer fidant is available: 999.0.0 (this is ${cli.version}). To get it, ${commandUpgradeHow()}.`;
  const lines = ended.stderr.split("\n");
  expect(lines[0]).toBe(notice);
  expect(lines.filter((line) => line === notice)).toHaveLength(1);
});
