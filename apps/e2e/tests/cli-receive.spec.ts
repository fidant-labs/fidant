import { mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import {
  closeCodes,
  closed,
  type Ended,
  expectRecorded,
  framesOf,
  needsCliAfter,
  startCli,
  startMenu,
} from "../src/cli.ts";
import {
  appReady,
  breakableSender,
  canaryFile,
  continueToLinks,
  delivered,
  expect,
  type Leaks,
  makeName,
  recipientRow,
} from "../src/fixtures.ts";
import { base32Token, type SeededRandom } from "../src/leaks/canary.ts";
import { cliOutputCaptures } from "../src/leaks/captures.ts";
import { leakFailed } from "../src/leaks/report.ts";
import { shellQuote, type Terminal } from "../src/terminal.ts";
import {
  addRecipient,
  checkDialog,
  MISMATCHED,
  makeFile,
  mistyped,
  openSender,
  senderNumber,
  sha256Hex,
  test,
} from "../src/transfer.ts";

// `fidant receive` (decision 0146) takes what a send link offers, from the send page and from
// `fidant send`. The CLI is a Node process, so as in cli-send.spec.ts its `--origin` is a recording
// proxy in front of the stack (decision 0049), which lets it send only `join` and `relay`, and the
// spec hands it each link at that proxy's origin: on stdin, or at its hidden prompt in a terminal.
// Every link's secret is watched and masked in no output, so the leak check fails if the CLI writes
// it, or the terminal echoes it. The names of the files and of the sender, which the CLI shows its
// user (0146 point 12), are masked in its own output only.
test.describe("receiving with the CLI", () => {
  // fidant receive came after 0.26.0.
  needsCliAfter("0.26.0");

  type Proxy = { origin: string; cert: string };
  const RECEIVES = { sends: ["join", "relay"] } as const;
  const NUMBER_QUESTION = /Press y if the sender sees the same number, n if it differs\./;
  const OFFER_QUESTION = /Press y to receive it, n to decline it\./;

  /**
   * How to end each CLI a test started and read its output, and what the scan masks there: every
   * copy of `names`, and the first copy of `once` on stdout, the link a sender prints or the secret
   * a terminal shows.
   */
  const started: {
    end: () => Promise<Pick<Ended, "stdout" | "stderr">>;
    names?: string[];
    once?: string;
  }[] = [];
  let dir = "";
  test.beforeEach(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "fidant-receive-")));
  });
  test.afterEach(async ({ leaks }) => {
    for (const { end, names, once } of started.splice(0)) {
      // In memory only, never written to observations/.
      leaks.capture(cliOutputCaptures("cli", await end(), once, names));
    }
    await rm(dir, { recursive: true, force: true });
  });

  /** The link as the CLI gets it, at the proxy's origin. */
  const linkAt = (proxy: Proxy, link: string) => {
    const { pathname, hash } = new URL(link);
    return new URL(pathname + hash, proxy.origin).href;
  };

  /**
   * Starts `fidant receive` in a terminal and types `link` at its prompt. With `secret`, which it
   * then shows, it names no folder and works in `folder`; otherwise it names `folder`, and only its
   * stdout goes to a file. `stdout` and `stderr` read what it wrote so far: one text with `secret`.
   */
  async function receiveInTerminal(
    proxy: Proxy,
    link: string,
    names: string[],
    secret?: string,
  ): Promise<{ terminal: Terminal; folder: string; stdout: () => Promise<string> }> {
    const folder = await mkdtemp(join(dir, "in-"));
    const out = `${folder}.out`;
    // The last word is an option, the default --wait, when there is no folder to name.
    const terminal = startMenu(proxy.origin, proxy.cert, secret ? "--wait=10" : folder, {
      args: ["receive"],
      wrap: secret ? `cd ${shellQuote(folder)} && exec "$@"` : `exec "$@" >${shellQuote(out)}`,
    });
    const stdout = () => (secret ? Promise.resolve(terminal.screen()) : readFile(out, "utf8"));
    started.push({
      end: async () => {
        const { transcript } = await terminal.kill();
        const shown = stripVTControlCharacters(transcript);
        return secret
          ? { stdout: shown, stderr: "" }
          : { stdout: await stdout().catch(() => ""), stderr: shown };
      },
      names,
      ...(secret && { once: secret }),
    });
    await terminal.waitFor(/press Enter\): /);
    await terminal.press(`${linkAt(proxy, link)}\r`);
    return { terminal, folder, stdout };
  }

  /** A watched secret of one line that isn't all ASCII. */
  function makeSecret(leaks: Leaks, canary: SeededRandom, label = "secret"): string {
    const secret = `${base32Token(canary.fork(label), 40)} åäö €`;
    leaks.watchContent(label, secret);
    return secret;
  }

  /** Checks that `folder` holds `files` only, whole. */
  async function expectFiles(folder: string, files: { name: string; bytes: Uint8Array }[]) {
    expect((await readdir(folder)).sort(), "no partial or other file").toEqual(
      files.map(({ name }) => name).sort(),
    );
    for (const { name, bytes } of files) {
      expect(sha256Hex(await readFile(join(folder, name)))).toBe(sha256Hex(bytes));
    }
  }

  test("fidant receive saves the send page's files and secret, across a connection that drops halfway", async ({
    demo,
    leaks,
    canary,
    observed,
    recordingProxy,
  }) => {
    const CHUNK = 2;
    const CHUNK_BYTES = 48 * 1024;
    // With the secret and the bundle's header, 7 CHUNKs.
    const files = [
      leaks.watch(canaryFile(canary.fork("first file"), { size: 100_001 })),
      leaks.watch(canaryFile(canary.fork("second file"), { size: 200_003 })),
    ];
    const secret = makeSecret(leaks, canary);
    const name = makeName(leaks, canary, "Anna");
    const sender = await demo.open("sender");
    await sender.addInitScript(breakableSender);
    await sender.goto("/send");
    await appReady(sender);
    await sender
      .getByLabel("Add file")
      .setInputFiles(
        files.map((file) => ({ name: file.name, mimeType: file.mime, buffer: file.bytes })),
      );
    await sender.getByRole("button", { name: "Add secret" }).click();
    await sender.getByLabel("Your secret").fill(secret);
    await continueToLinks(sender);
    const link = await addRecipient(leaks, sender, name);
    await sender.evaluate(() => Object.assign(globalThis, { stallAt: 4 }));

    const proxy = await recordingProxy("cli", RECEIVES);
    const folder = await mkdtemp(join(dir, "in-"));
    const cli = startCli(proxy.origin, proxy.cert, folder, {
      yes: false,
      args: ["receive"],
      stdin: `${linkAt(proxy, link)}\n`,
    });
    started.push({
      end: () => {
        cli.child.kill();
        return cli.exited;
      },
      names: files.map((file) => file.name),
    });
    // The fourth CHUNK is in the unfinished files, so the CLI has all that was sent.
    await expect
      .poll(async () => {
        const parts = await Promise.all(
          (await readdir(folder)).map((part) => stat(join(folder, part))),
        );
        return parts.reduce((sum, { size }) => sum + size, 0);
      })
      .toBeGreaterThan(3 * CHUNK_BYTES);
    // One call, so the next connection finds the sender no longer stalled.
    await sender.evaluate(() => {
      const g = globalThis as { cut?: () => void; stalled?: boolean };
      g.cut?.();
      g.stalled = false;
    });

    const ended = await cli.exited;
    expect(ended.code, ended.stderr).toBe(0);
    await expect(delivered(sender, name)).toBeAttached();
    const saved = [...files, { name: "secret.txt", bytes: Buffer.from(secret) }];
    await expectFiles(folder, saved);
    expect(ended.stdout, "stdout holds one path per item, in the sender's order").toBe(
      saved.map((item) => `${join(folder, item.name)}\n`).join(""),
    );
    for (const line of [
      "The connection to the sender dropped. Trying to continue the transfer for 2 minutes…",
      "Connected to the sender again. The transfer continues.",
    ]) {
      expect(ended.stderr.split("\n").filter((l) => l === line)).toHaveLength(1);
    }
    // Sending it all again would make it 11.
    expect(
      await sender.evaluate(
        (kind) => (globalThis as { sent?: Record<number, number> }).sent?.[kind],
        CHUNK,
      ),
      "CHUNKs sent over both connections",
    ).toBe(7);

    await expect.poll(async () => closed(await observed("cli").records(), proxy.origin)).toBe(true);
    const records = await observed("cli").records();
    expectRecorded(records, proxy.origin);
    expect(closeCodes(records, proxy.origin)).toEqual([1000, 1000]);
    const joins = framesOf(records, proxy.origin, "frame-sent").filter(
      (message) => message.t === "join",
    ) as { t: string; attempt?: string; wait?: boolean }[];
    const first = joins[0]?.attempt;
    expect(new Set(joins.map(({ attempt }) => attempt)).size, "one new attempt").toBe(2);
    expect(
      joins.filter(({ attempt, wait }) => (wait === true) !== (attempt !== first)),
      "only a join after the accept waits for the sender",
    ).toEqual([]);
  });

  test("fidant receive in a terminal saves the file and shows the secret that fidant send offers, after y", async ({
    leaks,
    canary,
    recordingProxy,
  }) => {
    const file = makeFile(leaks, canary, 300_001);
    const secret = makeSecret(leaks, canary);
    const from = makeName(leaks, canary, "Build");
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const proxyB = await recordingProxy("cli-b", { sends: ["host", "relay", "refuse", "path"] });
    const sender = startCli(proxyB.origin, proxyB.cert, path, {
      args: ["--from", from, "--secret"],
      stdin: secret,
    });
    const sent: (typeof started)[number] = {
      end: () => {
        sender.child.kill();
        return sender.exited;
      },
    };
    started.push(sent);
    const link = await sender.link;
    sent.once = link;
    leaks.watchKey("link secret from the CLI", new URL(link).hash.slice(1));

    const proxy = await recordingProxy("cli", RECEIVES);
    const names = [file.name, from];
    const { terminal, folder } = await receiveInTerminal(proxy, link, names, secret);
    await terminal.waitFor(OFFER_QUESTION);
    expect(terminal.screen()).toMatch(
      new RegExp(`^Offered: at most 30\\d kB from ${from} \\(not verified\\)\\r?$`, "m"),
    );
    expect(
      terminal.screen().includes(file.name),
      leakFailed("the file's name before the accept"),
    ).toBe(false);
    expect(await readdir(folder), "nothing is saved").toEqual([]);

    await terminal.press("y");
    const { code, transcript } = await terminal.exited;
    expect(code, transcript.replaceAll(secret, "…")).toBe(0);
    const delivery = await sender.exited;
    expect(delivery.code, delivery.stderr).toBe(0);
    expect(delivery.stderr).toContain("Delivered");
    await expectFiles(folder, [file]);
    const lines = stripVTControlCharacters(transcript).split("\r\n");
    // Neither the secret's name nor a path for it.
    expect(lines.slice(lines.indexOf("Checksum matched."))).toEqual([
      "Checksum matched.",
      `Saved ${join(folder, file.name)}`,
      join(folder, file.name),
      secret,
      "",
    ]);
  });

  test("fidant receive shows each secret typed at fidant send's prompts under its number", async ({
    leaks,
    canary,
    recordingProxy,
  }) => {
    const secrets = ["first secret", "second secret"].map((label) =>
      makeSecret(leaks, canary, label),
    );
    const [first = "", second = ""] = secrets;
    const proxyB = await recordingProxy("cli-b", { sends: ["host", "relay", "refuse", "path"] });
    const out = join(dir, "link");
    const sender = startMenu(proxyB.origin, proxyB.cert, "--print-links", {
      args: ["send", "--secret", "--secret"],
      wrap: `exec "$@" >${shellQuote(out)}`,
    });
    const sent: (typeof started)[number] = {
      end: async () => {
        const { transcript } = await sender.kill();
        const stdout = await readFile(out, "utf8").catch(() => "");
        return { stdout, stderr: stripVTControlCharacters(transcript) };
      },
    };
    started.push(sent);
    for (const [i, secret] of secrets.entries()) {
      await sender.waitFor(new RegExp(`Secret ${i + 1} of 2 \\(not shown;[^)]*\\): `));
      await sender.press(`${secret}\r`);
    }
    let link = "";
    await expect
      .poll(async () => {
        link = (await readFile(out, "utf8")).trim();
        return link;
      })
      .not.toBe("");
    sent.once = link;
    leaks.watchKey("link secret from the CLI", new URL(link).hash.slice(1));

    const proxy = await recordingProxy("cli", RECEIVES);
    const { terminal, folder } = await receiveInTerminal(proxy, link, [second], first);
    await terminal.waitFor(OFFER_QUESTION);
    await terminal.press("y");
    const { code, transcript } = await terminal.exited;
    expect(code).toBe(0);
    expect((await sender.exited).code).toBe(0);
    expect(await readdir(folder), "nothing is saved").toEqual([]);
    const lines = stripVTControlCharacters(transcript).split("\r\n");
    expect(lines.slice(lines.indexOf("Checksum matched."))).toEqual([
      "Checksum matched.",
      "Secret 1:",
      first,
      "Secret 2:",
      second,
      "",
    ]);
  });

  test("fidant receive declines the send page's offer after n", async ({
    demo,
    leaks,
    canary,
    recordingProxy,
  }) => {
    const sender = await openSender(demo, makeFile(leaks, canary, 30_001));
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name);
    const proxy = await recordingProxy("cli", RECEIVES);
    // The file's name is never shown, so the scan doesn't mask it.
    const { terminal, folder, stdout } = await receiveInTerminal(proxy, link, []);
    await terminal.waitFor(OFFER_QUESTION);
    await terminal.press("n");

    const { code } = await terminal.exited;
    expect(code, terminal.screen()).toBe(20);
    expect(terminal.screen()).toContain("You declined the offer, so nothing was received.");
    await expect(
      recipientRow(sender, name).getByText(
        `${name}'s link was opened, but the recipient declined. The link still works.`,
      ),
    ).toBeVisible();
    expect(await readdir(folder), "nothing is saved").toEqual([]);
    expect(await stdout()).toBe("");
  });

  test("fidant receive shows the send page's safety number: n ends both sides, and the offer waits for both to confirm", async ({
    demo,
    leaks,
    canary,
    recordingProxy,
  }) => {
    const file = makeFile(leaks, canary, 300_001);
    const from = makeName(leaks, canary, "David");
    const sender = await openSender(demo, file, from);
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name, true);
    const proxy = await recordingProxy("cli", RECEIVES);
    /** Starts a run and waits for its question, with the same number on both sides. */
    const compare = async (names: string[]) => {
      const run = await receiveInTerminal(proxy, link, names);
      const [, number] = await run.terminal.waitFor(/Safety number: (\d{3} \d{3})\s/);
      expect(number, "the terminal's number is the page's").toBe(await senderNumber(sender, name));
      await run.terminal.waitFor(NUMBER_QUESTION);
      return run;
    };

    // Nothing of the offer is shown in this run, so the scan masks nothing.
    const differs = await compare([]);
    await differs.terminal.press("n");
    const refused = await differs.terminal.exited;
    expect(refused.code, differs.terminal.screen()).toBe(1);
    expect(differs.terminal.screen()).toContain(
      "You or the sender said that the safety numbers differ, so nothing was received.",
    );
    const row = recipientRow(sender, name);
    await expect(row.getByText("The link still works. Ask them to press Try again")).toBeVisible();
    await expect(row.getByText(MISMATCHED, { exact: true })).toBeVisible();
    expect(await readdir(differs.folder), "nothing is saved").toEqual([]);

    // The link still works: a new run is a new connection, with a new number.
    const { terminal, folder, stdout } = await compare([file.name, from]);
    await checkDialog(sender, name).getByRole("button", { name: "It matches" }).click();
    await expect(row.getByText("Waiting for them to confirm too")).toBeVisible();
    const before = terminal.screen();
    expect(before, leakFailed("the offer before both confirmed")).not.toContain("Offered:");
    expect(before.includes(from), leakFailed("who sends it before both confirmed")).toBe(false);
    await terminal.press("y");
    await terminal.waitFor(OFFER_QUESTION);
    expect(terminal.screen()).toContain(` from ${from} (not verified)`);
    expect(await readdir(folder), "nothing is saved yet").toEqual([]);
    await terminal.press("y");
    const { code } = await terminal.exited;
    expect(code, terminal.screen()).toBe(0);
    await expect(delivered(sender, name)).toBeAttached();
    await expectFiles(folder, [file]);
    expect(await stdout(), "stdout holds the path only").toBe(`${join(folder, file.name)}\n`);
  });

  test.describe("with a mistyped link", () => {
    // 0.29.0 says that it couldn't connect.
    needsCliAfter("0.29.0");

    test("fidant receive says that the link is wrong, and writes no part of it", async ({
      demo,
      leaks,
      canary,
      recordingProxy,
    }) => {
      const sender = await openSender(demo, makeFile(leaks, canary, 100_001));
      const link = await addRecipient(leaks, sender, makeName(leaks, canary, "Anna"));
      const proxy = await recordingProxy("cli", RECEIVES);
      const folder = await mkdtemp(join(dir, "in-"));
      const cli = startCli(proxy.origin, proxy.cert, folder, {
        yes: false,
        args: ["receive"],
        stdin: `${linkAt(proxy, mistyped(leaks, link))}\n`,
      });
      started.push({
        end: () => {
          cli.child.kill();
          return cli.exited;
        },
      });
      const { code, stderr } = await cli.exited;
      expect(code).toBe(1);
      expect(stderr).toContain("This link doesn't work: part of it may be missing or wrong.");
      await expect(sender.getByText("part of it seems to be wrong")).toBeVisible();
    });
  });
});
