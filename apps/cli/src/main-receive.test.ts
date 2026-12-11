import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLink } from "@fidant/transfer/link";
import { EXIT } from "./exit-codes.ts";
import { main, run, UNREACHABLE } from "./run-main.ts";
import { NOT_A_SEND_LINK } from "./send-link.ts";

const { url, linkId, secret } = createLink("https://127.0.0.1:9");
const GIVEN =
  "What you gave isn't shown in case it is the link: paste that at the prompt or pipe it in, never as an argument.";

test("fidant receive refuses a link anywhere on the command line before any request, and shows no part of it", async () => {
  const place = (reason: string) =>
    `can't save in the place you named: no such file or directory (${reason}). ${GIVEN}`;
  const option = `fidant receive doesn't take an option you gave, or its value. ${GIVEN} fidant receive --help lists the options.`;
  const origin = "--origin must be an https:// origin, like https://fidant.se";
  const signaling =
    "--signaling must be a wss:// address ending in /signal, like wss://fidant.se/signal";
  const wait = "--wait must be at least 1 second and at most 35791 minutes";
  const one = `name one folder and nothing else. ${GIVEN}`;
  for (const [args, message] of [
    [[url], place("ENOENT")],
    [["--", url], place("ENOENT")],
    [["-y", secret], place("ENOENT")],
    [[".", url], one],
    [[url, "."], one],
    [["--link", url], option],
    [[`--link=${url}`], option],
    [[`--${secret}`], option],
    [[`-${secret}`], option],
    [[`-y=${url}`], option],
    [[`--no-interactive=${url}`], option],
    [[`--secret=${url}`], option],
    [["--origin", url], origin],
    [[`--origin=${url}`], origin],
    [["--signaling", url], signaling],
    [["--wait", url], wait],
  ] as const) {
    const label = args.join(" ").replaceAll(url, "<link>").replaceAll(secret, "<key>");
    // A good link on stdin too: were the arguments let through, the run would go on to the server.
    const result = await run(["receive", ...UNREACHABLE, ...args], url);
    assert.equal(result.stderr, `fidant: ${message}\n`, label);
    assert.equal(result.code, EXIT.usage, label);
    assert.equal(result.stdout, "", label);
    const said = result.stdout + result.stderr;
    assert.ok(!said.includes(secret) && !said.includes(linkId), label);
  }
});

test("fidant receive takes no other command's option", async () => {
  for (const option of [
    "--to=Anna",
    "--from=Anna",
    "--relay",
    "--check",
    "--secret",
    "--pick=Soup",
    "--print-links",
    "--no-open",
    "--group",
    "--max-size=5MB",
    "--file=ID",
  ]) {
    const result = await run(["receive", option, ...UNREACHABLE], url);
    assert.equal(result.code, EXIT.usage, option);
    assert.match(result.stderr, /^fidant: fidant receive doesn't take an option/, option);
    assert.doesNotMatch(result.stderr, /Anna|Soup|ID\b/, option);
  }
});

test("a bad link from a pipe stops fidant receive before any request, and a good one goes on to the floor check", async () => {
  const elsewhere = createLink("https://files.example").url;
  for (const [stdin, message] of [
    ["", NOT_A_SEND_LINK],
    [secret, NOT_A_SEND_LINK],
    [url.slice(0, -1), NOT_A_SEND_LINK],
    [`${url}\n${url}\n`, NOT_A_SEND_LINK],
    [
      elsewhere,
      "The send link is for https://files.example, not https://127.0.0.1:9: pass --origin https://files.example to receive from it.",
    ],
  ] as const) {
    const result = await run(["receive", ...UNREACHABLE], stdin);
    assert.equal(result.stderr, `fidant: ${message}\n`);
    assert.equal(result.code, EXIT.usage);
    assert.equal(result.stdout, "");
  }
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-receive-"));
  try {
    for (const args of [[], ["-y"], ["--wait", "1"], [dir]]) {
      const result = await run(["receive", ...args, ...UNREACHABLE], `${url}\n`);
      assert.equal(result.code, EXIT.error);
      assert.match(result.stderr, /^fidant: (Can't reach|Nothing answers at) https:/);
      assert.ok(!result.stderr.includes(linkId) && !result.stderr.includes(secret));
      assert.equal(result.stdout, "");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("fidant receive needs a folder it can write to, checked before the link is read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-receive-"));
  try {
    const file = join(dir, "file.txt");
    await writeFile(file, "x");
    const locked = join(dir, "locked");
    await mkdir(locked, 0o500);
    for (const [folder, problem] of [
      [file, "the place you named is not a folder."],
      // root can write anywhere, so the mode alone proves nothing there.
      ...(process.getuid?.() === 0
        ? []
        : [[locked, "can't save in the place you named: permission denied (EACCES)."] as const]),
    ] as const) {
      const result = await run(["receive", folder, ...UNREACHABLE], "not a link");
      assert.equal(result.code, EXIT.usage);
      assert.equal(result.stderr, `fidant: ${problem} ${GIVEN}\n`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("fidant receive reads a link from a file, and says why when stdin can't be read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-receive-"));
  try {
    await writeFile(join(dir, "link.txt"), `${url}\n`);
    const from = (redirect: string) =>
      new Promise<string>((resolve) => {
        const argv = [process.execPath, main, "receive", ...UNREACHABLE];
        execFile(
          "sh",
          ["-c", `"$@" ${redirect}`, "sh", ...argv],
          { cwd: dir, timeout: 5000 },
          (error, _stdout, stderr) =>
            resolve(`${(error as { code?: number } | null)?.code}: ${stderr}`),
        );
      });
    assert.match(await from("< link.txt"), /^1: fidant: (Can't reach|Nothing answers at) /);
    // Open for writing only.
    assert.match(await from("0> out.txt"), /^2: fidant: can't read the link: .*\(EBADF\)\n$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("fidant receive on a terminal needs stderr there too, where it asks for the link", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-receive-"));
  try {
    const err = join(dir, "err.txt");
    // A terminal from script(1), as in main-submit.test.ts, with stderr sent to a file.
    const argv = [process.execPath, main, "receive", ...UNREACHABLE];
    const inner = `${argv.map((word) => `'${word}'`).join(" ")} 2> '${err}'`;
    const script =
      process.platform === "darwin"
        ? `script -q /dev/null sh -c "${inner}"`
        : `script -qe -c "${inner}" /dev/null`;
    const code = await new Promise((resolve) => {
      execFile("sh", ["-c", `${script} < /dev/null`], { timeout: 10_000 }, (error) =>
        resolve((error as { code?: number } | null)?.code ?? 0),
      );
    });
    assert.equal(
      await readFile(err, "utf8"),
      "fidant: fidant receive asks for the link on stderr: leave stderr on the terminal, or pipe the link in.\n",
    );
    assert.equal(code, EXIT.usage);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("--help lists the commands in order, and fidant receive's own help how to give the link", async () => {
  const overview = await run(["--help"]);
  const listed = overview.stdout.match(/Commands:\n([\s\S]*?)\n\n/)?.[1] ?? "";
  assert.deepEqual(
    [...listed.matchAll(/^ {2}([a-z]+) /gm)].map((match) => match[1]),
    ["send", "receive", "request", "submit", "browser"],
  );
  const { stdout } = await run(["receive", "--help"]);
  assert.match(stdout, /^Usage: fidant receive \[options\] \[<folder>\]\n/);
  assert.deepEqual(
    [...stdout.matchAll(/^ {2}(?:-\w, )?(--[a-z-]+) /gm)].map((match) => match[1]),
    ["--no-interactive", "--origin", "--signaling", "--wait", "--help"],
  );
  const text = stdout.replace(/\s+/g, " ");
  for (const said of [
    "pbpaste | fidant receive",
    "never as an argument",
    "A pipe can't answer questions: to be asked before it saves, or to confirm a safety number, run fidant receive and paste the link at the prompt.",
  ]) {
    assert.ok(text.includes(said), said);
  }
  assert.doesNotMatch(text, /echo/);
});
