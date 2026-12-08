import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { chmod, link, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createRequest } from "@fidant/transfer/request";
import { EXIT } from "./exit-codes.ts";
import { REFUSALS } from "./file-problem.ts";
import { IN_STEP_FILE, STEP_FILES } from "./link-output.ts";

const main = fileURLToPath(new URL("./main.ts", import.meta.url));

/**
 * Runs the CLI without a terminal, so the menu stays closed. With `stdin`, the CLI
 * reads it from a pipe that then closes. `env` adds to the environment, which clears `CI` unless
 * `env` sets it: GitHub Actions sets `CI=true`, which refuses --print-links into a pipe.
 */
function run(
  args: string[],
  stdin?: string | Uint8Array,
  env: NodeJS.ProcessEnv = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [main, ...args],
      { timeout: 5000, env: { ...process.env, CI: "", ...env } },
      (error, stdout, stderr) =>
        resolve({ code: error ? ((error as { code?: number }).code ?? null) : 0, stdout, stderr }),
    );
    if (stdin !== undefined) {
      // The CLI may exit before it reads it all, as it does past its read cap.
      child.stdin?.on("error", () => {});
      child.stdin?.end(stdin);
    }
  });
}

// Nothing listens there, so a floor check would fail with another message.
const UNREACHABLE = ["--origin", "https://127.0.0.1:9"];

test("fidant browser refuses the sender's own options instead of ignoring them", async () => {
  for (const [flag, name] of [
    ["--relay", "--relay"],
    ["--to=Anna", "--to"],
    ["-y", "--no-interactive"],
  ] as const) {
    const result = await run(["browser", "--no-open", flag, ...UNREACHABLE, main]);
    assert.equal(result.code, 2, flag);
    assert.match(result.stderr, new RegExp(`${name} can't be used with fidant browser`), flag);
  }
});

test("a usage error prints the command's usage lines, not its options", async () => {
  for (const [args, problem, command] of [
    [["send", ...Array<string>(11).fill("a")], /send at most 10 items at once/, "fidant send"],
    [["send", "--secret", ...Array<string>(10).fill("a")], /send at most 10 items/, "fidant send"],
    [["send"], /name the file to send/, "fidant send"],
    [["--nonsense", main], /Unknown option '--nonsense'/, "fidant"],
    [["submit"], /name the request link/, "fidant submit"],
    [["browser", "a", "b"], /name one file/, "fidant browser"],
  ] as const) {
    const result = await run([...args]);
    assert.equal(result.code, 2, args.join(" "));
    assert.match(result.stderr, problem, args.join(" "));
    assert.match(result.stderr, /\nUsage: fidant /, args.join(" "));
    const lists = command === "fidant" ? "commands" : "options";
    assert.ok(
      result.stderr.endsWith(`\n\n${command} --help lists the ${lists}.\n`),
      args.join(" "),
    );
    assert.doesNotMatch(result.stderr, /Options:/, args.join(" "));
  }
});

test("each command refuses the other commands' flags", async () => {
  for (const [args, problem] of [
    [["send", "--no-open", main], /--no-open is an option of fidant browser/],
  ] as const) {
    const result = await run([...args]);
    assert.equal(result.code, 2, args.join(" "));
    assert.match(result.stderr, problem, args.join(" "));
  }
});

test("fidant with nothing to send prints the overview with the usage code", async () => {
  for (const args of [[], UNREACHABLE]) {
    const result = await run([...args]);
    assert.equal(result.code, 2, args.join(" "));
    assert.match(
      result.stderr,
      /^Sends a file[\s\S]*\nUsage: fidant <command> \[options\]\n[\s\S]*Commands:\n[\s\S]*Examples:\n {2}fidant report\.pdf +Same as fidant send report\.pdf\n/,
      args.join(" "),
    );
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("options may come before the command, and an option's value is no command", async () => {
  const help = await run(["--origin", "https://127.0.0.1:9", "send", "--help"]);
  assert.match(help.stdout, /^Usage: fidant send /);
  const browser = await run([...UNREACHABLE, "browser", "--to", "Anna", main]);
  assert.match(browser.stderr, /--to can't be used with fidant browser/);
  const value = await run(["-y", "--print-links", "--from", "send", ...UNREACHABLE, main]);
  assert.doesNotMatch(value.stderr, /fidant send|name one file/);
  const ended = await run(["-y", "--print-links", ...UNREACHABLE, "--", "send"]);
  assert.match(ended.stderr, /send: no such file/);
});

test("fidant send runs as bare fidant does", async () => {
  const send = await run(["send", "--to", "Anna", ...UNREACHABLE, main]);
  assert.equal(send.code, 2);
  assert.equal(send.stderr, NEEDS_FLAG);
});

test("the removed answer command and --answer and --browser options are refused (FID-742)", async () => {
  const { url } = await createRequest("https://127.0.0.1:9");
  for (const [args, problem] of [
    // answer is no command now, so it reads as a file, and nothing is sent without --print-links.
    [["answer", url, main], /add --print-links/],
    [["--answer", url, main], /Unknown option '--answer'/],
    [["--browser", "--no-open", main], /Unknown option '--browser'/],
    [["send", "--browser", main], /Unknown option '--browser'/],
  ] as const) {
    const result = await run([...args, ...UNREACHABLE]);
    assert.equal(result.code, EXIT.usage, args.join(" "));
    assert.match(result.stderr, problem, args.join(" "));
    assert.doesNotMatch(result.stderr, /Can't reach/, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("--to without the menu needs --print-links, refused before the server is checked", async () => {
  const result = await run(["--to", "Anna", ...UNREACHABLE, main]);
  assert.equal(result.code, 2);
  assert.equal(result.stderr, NEEDS_FLAG);
  assert.equal(result.stdout, "");
});

test("--no-open without fidant browser is refused before the server is checked", async () => {
  const result = await run(["--no-open", ...UNREACHABLE, main]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--no-open is an option of fidant browser/);
});

test("an unknown option or a bad --origin exits with the usage code", async () => {
  for (const [args, problem] of [
    [["--nonsense", main], /Unknown option '--nonsense'/],
    [["-y", "--origin", "http://fidant.se", main], /--origin must be an https:\/\/ origin/],
  ] as const) {
    const result = await run([...args]);
    assert.equal(result.code, 2, args.join(" "));
    assert.match(result.stderr, problem, args.join(" "));
  }
});

test("--version prints the version in package.json and nothing else", async () => {
  const { version } = JSON.parse(
    await readFile(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"),
  ) as { version: string };
  assert.match(version, /^\d+\.\d+\.\d+$/);
  for (const args of [["--version"], ["-V"], ["send", "-V"], ["submit", "-V"], ["browser", "-V"]]) {
    const { code, stdout } = await run(args);
    assert.equal(code, 0, args.join(" "));
    assert.equal(stdout, `${version}\n`, args.join(" "));
  }
});

test("an unreadable file is refused at once with the reason, in every mode", {
  skip: process.getuid?.() === 0 ? "root reads every file" : false,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-"));
  try {
    const path = join(dir, "secret.txt");
    await writeFile(path, "no peeking\n");
    await chmod(path, 0o000);
    for (const args of [
      ["browser", "--no-open"],
      ["-y", "--print-links"],
    ]) {
      const result = await run([...args, ...UNREACHABLE, path]);
      assert.equal(result.code, 1, args.join(" "));
      assert.equal(
        result.stderr,
        `fidant: cannot read ${path}: permission denied (EACCES)\n`,
        args.join(" "),
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("--signaling that isn't a plain wss:// /signal address is refused before the server is checked", async () => {
  for (const value of [
    "ws://fidant.se/signal",
    "wss://fidant.se/other",
    "wss://fidant.se:443/signal",
    "https://fidant.se/signal",
    "nonsense",
  ]) {
    const result = await run(["-y", "--print-links", "--signaling", value, ...UNREACHABLE, main]);
    assert.equal(result.code, 2, value);
    assert.match(result.stderr, /--signaling must be a wss:\/\/ address/, value);
  }
});

test("--signaling with fidant browser is refused", async () => {
  const result = await run([
    "browser",
    "--no-open",
    "--signaling",
    "wss://fidant.se/signal",
    ...UNREACHABLE,
    main,
  ]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--signaling can't be used with fidant browser/);
});

test("--help lists --signaling, with recipients for send and the requester for submit", async () => {
  const { stdout: send } = await run(["send", "--help"]);
  assert.match(
    send,
    /--signaling <url> .*\n\s+Links connect only if the recipients' pages use it too\n/,
  );
  assert.doesNotMatch(send, /requester|not the pages' list/);
  const { stdout: submit } = await run(["submit", "--help"]);
  assert.match(submit, /--signaling <url> .*\n\s+The requester's page must use the same server\n/);
  assert.doesNotMatch(submit, /recipients' pages/);
});

test("a file name the send page would refuse is refused before the server is checked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-"));
  try {
    for (const name of ["three   spaces.txt", "bell\u0007.txt", "right\u202Eto-left.txt"]) {
      const file = join(dir, name);
      await writeFile(file, "hello");
      const result = await run(["-y", "--print-links", ...UNREACHABLE, file]);
      assert.equal(result.code, 1, name);
      assert.equal(result.stderr, `fidant: ${REFUSALS.unsafe}\n`, name);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("--from the send page would refuse is refused before the server is checked", async () => {
  for (const [from, problem] of [
    ["x".repeat(101), /Your name is too long/],
    ["right‮to-left", /Your name contains characters that can't be sent/],
    ["ㅤ", /Your name contains characters that can't be sent/],
    ["Anna   Berg", /Your name contains characters that can't be sent/],
  ] as const) {
    const result = await run(["-y", "--print-links", "--from", from, ...UNREACHABLE, main]);
    assert.equal(result.code, 2, from);
    assert.match(result.stderr, problem, from);
  }
});

test("--from is trimmed before it is checked", async () => {
  // Spaces around the name would be three in a row if kept; trimmed, the floor check runs.
  const result = await run(["-y", "--print-links", "--from", "   Anna   ", ...UNREACHABLE, main]);
  assert.equal(result.code, 1);
  assert.doesNotMatch(result.stderr, /Your name/);
  assert.match(result.stderr, /Can't reach/);
});

test("--from with fidant browser is refused", async () => {
  const result = await run(["browser", "--no-open", "--from", "Anna", ...UNREACHABLE, main]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--from can't be used with fidant browser/);
});

test("--help lists --from", async () => {
  const result = await new Promise<string>((resolve) => {
    execFile(process.execPath, [main, "send", "--help"], { timeout: 5000 }, (_error, stdout) =>
      resolve(stdout),
    );
  });
  assert.match(result, /--from <name>/);
  assert.doesNotMatch(result, /No sender's name/);
});

const SECRET_ARGUMENT =
  "fidant: --secret takes no argument: pipe the secret in, or type it at the prompt.\n";

test("--secret refuses a secret given as an argument without showing it", async () => {
  for (const args of [["--secret=hunter2"], ["-y", "--secret=hunter2"]]) {
    // stdin holds a secret too, so only the argument can be the reason for the refusal.
    const result = await run([...args, ...UNREACHABLE], "piped\n");
    assert.equal(result.code, 2, args.join(" "));
    assert.equal(result.stderr, SECRET_ARGUMENT, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("a file given with --secret is never named in an error, in case it is the secret", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-"));
  try {
    // A secret typed where a file goes reads as a file that isn't there.
    const unnamed = "it isn't named in case it is the secret";
    const refused = join(dir, "hunter2   pw.txt");
    await writeFile(refused, "hello");
    for (const [args, stderr] of [
      [["--secret", "hunter2"], undefined],
      [["hunter2", "--secret"], undefined],
      [
        ["--secret", "hunter2", main],
        `fidant: a file given with --secret can't be read; ${unnamed}.\n`,
      ],
      [
        [main, "hunter2", "--secret"],
        `fidant: a file given with --secret can't be read; ${unnamed}.\n`,
      ],
      [
        ["--secret", join(dir, "hunter2")],
        `fidant: a file given with --secret can't be read; ${unnamed}.\n`,
      ],
      [["--secret", dir], `fidant: something given with --secret is not a file; ${unnamed}.\n`],
      [["--secret", refused], `fidant: ${REFUSALS.unsafe}\n`],
      [["--secret", ...Array<string>(10).fill("hunter2")], undefined],
    ] as const) {
      const label = args.join(" ");
      for (const output of [[], ["-y", "--print-links"]]) {
        const result = await run([...output, ...args, ...UNREACHABLE], "piped\n");
        assert.notEqual(result.code, 0, label);
        assert.doesNotMatch(result.stderr, /hunter2/, label);
        assert.equal(result.stdout, "", label);
        if (stderr !== undefined && output.length > 0) {
          assert.equal(result.stderr, stderr, label);
        }
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("without --secret, a refused file among several is named", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-"));
  try {
    const refused = join(dir, "three   spaces.txt");
    await writeFile(refused, "hello");
    const result = await run(["-y", "--print-links", ...UNREACHABLE, main, refused]);
    assert.equal(result.code, 1);
    assert.equal(result.stderr, `fidant: three   spaces.txt: ${REFUSALS.unsafe}\n`);
    const missing = await run(["-y", "--print-links", ...UNREACHABLE, main, join(dir, "gone")]);
    assert.match(missing.stderr, /^fidant: cannot read .*gone: no such file/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("several files, and files with a piped secret, go on to the floor check", async () => {
  for (const [args, stdin] of [
    [[main, main], undefined],
    [[main, "--secret", main], "piped\n"],
  ] as const) {
    const result = await run(["-y", "--print-links", ...UNREACHABLE, ...args], stdin);
    assert.equal(result.code, 1, args.join(" "));
    assert.match(result.stderr, /Can't reach/, args.join(" "));
  }
});

test("fidant submit and fidant browser still take one file", async () => {
  const { url } = await createRequest("https://127.0.0.1:9");
  for (const [args, problem] of [
    [["submit", url, main, main], /name one file/],
    [["submit", url, "--secret", main], /--secret takes no argument/],
    [["browser", "--no-open", main, main], /name one file/],
  ] as const) {
    const result = await run([...args, ...UNREACHABLE], "piped\n");
    assert.equal(result.code, EXIT.usage, args.join(" "));
    assert.match(result.stderr, problem, args.join(" "));
  }
});

test("--secret refuses a mistyped secret that looks like an option without showing it", async () => {
  for (const args of [
    ["--secret", "--hunter2"],
    ["--secret", "-xyz"],
    ["-xyz", "--secret"],
    ["--secret", "--hunter2=pw"],
    ["--secret", "--from"],
  ]) {
    const result = await run([...args, ...UNREACHABLE], "piped\n");
    const label = args.join(" ");
    assert.equal(result.code, 2, label);
    assert.equal(
      result.stderr,
      "fidant: an option or its value wasn't understood, and with --secret it isn't shown in case it is the secret: pipe the secret in, or type it at the prompt. fidant --help lists the options.\n",
      label,
    );
    assert.equal(result.stdout, "", label);
  }
});

test("without --secret, an unknown option is still named", async () => {
  const result = await run(["--hunter2", ...UNREACHABLE, main]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Unknown option '--hunter2'/);
});

test("--secret with fidant browser is refused", async () => {
  const result = await run(["--secret", "browser", "--no-open", ...UNREACHABLE], "hunter2\n");
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--secret can't be used with fidant browser/);
  assert.doesNotMatch(result.stderr, /hunter2/);
});

test("a piped secret the send page would refuse is refused before the server is checked", async () => {
  for (const [label, input, problem] of [
    ["empty", "", "Nothing to send: the secret is empty."],
    ["one line break", "\n", "Nothing to send: the secret is empty."],
    ["one CRLF", "\r\n", "Nothing to send: the secret is empty."],
    [
      "10,001 characters",
      `${"a".repeat(10_001)}\n`,
      "10,001 of 10,000 characters. Shorten the secret to share it.",
    ],
    [
      "past the read cap",
      "a".repeat(100_000),
      "More than 10,000 characters. Shorten the secret to share it.",
    ],
    ["invalid UTF-8", new Uint8Array([0x68, 0x75, 0xff, 0x6e]), "The secret isn't UTF-8 text."],
  ] as const) {
    const result = await run(["--secret", "--print-links", ...UNREACHABLE], input);
    assert.equal(result.code, 1, label);
    assert.equal(result.stderr, `fidant: ${problem}\n`, label);
    assert.equal(result.stdout, "", label);
  }
});

test("a piped secret that can be sent goes on to the floor check, never shown", async () => {
  const result = await run(["--secret", "--print-links", ...UNREACHABLE], "hunter2\n");
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Can't reach/);
  assert.doesNotMatch(result.stderr, /hunter2/);
  assert.equal(result.stdout, "");
});

test("--from is checked beside a piped secret before the server is checked", async () => {
  const result = await run(
    ["--secret", "--print-links", "--from", "x".repeat(101), ...UNREACHABLE],
    "hunter2\n",
  );
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Your name is too long/);
  assert.doesNotMatch(result.stderr, /hunter2/);
});

test("--from is checked before the secret is read, so nobody types a secret to be refused", async () => {
  // Empty stdin would be refused as empty if it were read first.
  const result = await run(
    ["--secret", "--print-links", "--from", "x".repeat(101), ...UNREACHABLE],
    "",
  );
  assert.equal(result.code, 2);
  assert.match(result.stderr, /Your name is too long/);
});

test("--to with a piped secret needs --print-links, since a pipe gets no menu", async () => {
  const result = await run(["--secret", "--to", "Anna", ...UNREACHABLE], "hunter2\n");
  assert.equal(result.code, 2);
  assert.equal(result.stderr, NEEDS_FLAG);
});

test("--help lists --secret and no longer lists the secret as a gap", async () => {
  const { stdout } = await run(["send", "--help"]);
  assert.match(stdout, /fidant send \[options\] <file>\.\.\.\n/);
  assert.match(stdout, /fidant send \[options\] \[<file>\.\.\.\] --secret/);
  assert.match(stdout, /--secret {2,}Send a secret text/);
  assert.match(stdout, /never from an argument/);
  assert.doesNotMatch(stdout, /no secret text/);
});

test("every help ends with the documentation link, lists no exit codes and fits in 80 columns", async () => {
  for (const command of [[], ["send"], ["submit"], ["request"], ["browser"]]) {
    const { stdout } = await run([...command, "--help"]);
    assert.ok(stdout.endsWith("\n\nDocumentation:\n  https://fidant.se/how\n"), command.join(" "));
    assert.doesNotMatch(stdout, /Exit status/, command.join(" "));
    for (const line of stdout.split("\n")) {
      assert.ok(line.length <= 80, `${command.join(" ")}: ${line}`);
    }
  }
});

test("a bad FIDANT_TEST_* setting is refused before the server is checked", async () => {
  for (const env of [
    { FIDANT_TEST_STALL_MS: "0" },
    { FIDANT_TEST_SETUP_TIMEOUT_MS: "60001" },
    { FIDANT_TEST_STALL_MS: "100", FIDANT_TEST_TYPO: "1" },
  ]) {
    const result = await run(["-y", "--print-links", ...UNREACHABLE, main], undefined, env);
    assert.equal(result.code, 2, JSON.stringify(env));
    assert.match(result.stderr, /fidant: FIDANT_TEST_/, JSON.stringify(env));
  }
});

test("an unknown FIDANT_TEST_* name alone is ignored", async () => {
  const result = await run(["-y", "--print-links", ...UNREACHABLE, main], undefined, {
    FIDANT_TEST_TYPO: "1",
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Can't reach/);
  assert.doesNotMatch(result.stderr, /FIDANT_TEST_/);
});

test("good FIDANT_TEST_* settings let the CLI go on to the server check", async () => {
  const result = await run(["-y", "--print-links", ...UNREACHABLE, main], undefined, {
    FIDANT_TEST_STALL_MS: "100",
    FIDANT_TEST_SETUP_TIMEOUT_MS: "5000",
  });
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Can't reach/);
});

test("FIDANT_TEST_* settings are ignored by fidant browser", async () => {
  // fidant browser serves the file until its wait ends, here after about a second, and then exits
  // with the timeout code (decision 0057).
  const result = await run(
    ["browser", "--no-open", "--wait", "0.02", ...UNREACHABLE, main],
    undefined,
    {
      FIDANT_TEST_STALL_MS: "0",
    },
  );
  assert.equal(result.code, 124);
  assert.doesNotMatch(result.stderr, /FIDANT_TEST_/);
});

test("--help names no test setting", async () => {
  for (const command of [[], ["send"], ["submit"], ["request"], ["browser"]]) {
    const { stdout } = await run([...command, "--help"]);
    assert.match(stdout, /^(Sends a file[\s\S]*\n)?Usage: fidant /, command.join(" "));
    assert.doesNotMatch(stdout, /FIDANT_TEST|STALL_MS|SETUP_TIMEOUT/i, command.join(" "));
  }
});

const NEEDS_FLAG =
  "fidant: Without the menu, the link goes only to stdout: add --print-links. Whatever reads stdout gets the link and its key.\n";

test("without the menu and without --print-links, nothing is read or sent and nothing printed", async () => {
  for (const [args, stdin] of [
    [["-y", ...UNREACHABLE, main], undefined],
    [[...UNREACHABLE, main], undefined],
    // A piped secret is refused before it is read: empty stdin would be refused as empty.
    [["--secret", ...UNREACHABLE], ""],
    [["--secret", ...UNREACHABLE], "hunter2\n"],
  ] as const) {
    const result = await run([...args], stdin);
    assert.equal(result.code, 2, args.join(" "));
    // The refusal, not the floor check's "Can't reach": no request was sent.
    assert.equal(result.stderr, NEEDS_FLAG, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("without --print-links, the file is not read: a missing one gets the same refusal", async () => {
  const result = await run(["-y", ...UNREACHABLE, "/nonexistent/fidant-file"]);
  assert.equal(result.stderr, NEEDS_FLAG);
  assert.equal(result.code, 2);
  assert.equal(result.stdout, "");
});

test("--print-links refuses --to names it can't print, before anything is read or sent", async () => {
  const many = Array.from({ length: 257 }, (_, i) => `--to=r${i}`);
  for (const [args, stdin, problem] of [
    [["--to", "An\tna", "--print-links", ...UNREACHABLE, main], undefined, /control character/],
    [["--to", "Anna\n", "--print-links", ...UNREACHABLE, main], undefined, /control character/],
    [["--to", "  ", "--print-links", ...UNREACHABLE, main], undefined, /can't be blank/],
    [["--to", "x".repeat(41), "--print-links", ...UNREACHABLE, main], undefined, /at most 40/],
    [
      ["--to", "Anna", "--to", " Anna", "--print-links", ...UNREACHABLE, main],
      undefined,
      /the same/,
    ],
    [[...many, "--print-links", ...UNREACHABLE, main], undefined, /at most 256 recipients/],
    // A missing file isn't read: the names are refused first.
    [["--to", "", "--print-links", ...UNREACHABLE, "/nonexistent/fidant-file"], undefined, /blank/],
    // Empty stdin would be refused as empty if the secret were read first.
    [["--secret", "--to", "Anna", "--to", "Anna", "--print-links", ...UNREACHABLE], "", /the same/],
  ] as const) {
    const result = await run([...args], stdin);
    const label = args.slice(0, 4).join(" ");
    assert.equal(result.code, 2, label);
    assert.match(result.stderr, problem, label);
    // The refusal, not the floor check's "Can't reach": no request was sent.
    assert.doesNotMatch(result.stderr, /Can't reach/, label);
    assert.equal(result.stdout, "", label);
  }
});

test("--to names with --print-links into a pipe go on to the server check", async () => {
  for (const [args, stdin] of [
    [["--to", "Anna", "--to", "Build box", "--print-links", ...UNREACHABLE, main], undefined],
    [
      ["--secret", "--to", " Anna ", "--to", "Build box", "--print-links", ...UNREACHABLE],
      "hunter2\n",
    ],
  ] as const) {
    const result = await run([...args], stdin);
    assert.equal(result.code, 1, args.join(" "));
    assert.match(result.stderr, /Can't reach/, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("--print-links with fidant browser is refused", async () => {
  const result = await run(["browser", "--no-open", "--print-links", ...UNREACHABLE, main]);
  assert.equal(result.code, 2);
  assert.match(result.stderr, /--print-links can't be used with fidant browser/);
});

test("in CI, --print-links into a pipe is refused before the server is checked", async () => {
  const result = await run(["--print-links", ...UNREACHABLE, main], undefined, { CI: "true" });
  assert.equal(result.code, 2);
  assert.equal(
    result.stderr,
    "fidant: In CI, --print-links prints only into a file (> links.tsv): the job log keeps what stdout prints.\n",
  );
  assert.equal(result.stdout, "");
});

/** Runs the CLI with --print-links in CI, with stdout opened on `out`. */
async function runIntoFile(
  out: string,
  env: NodeJS.ProcessEnv,
): Promise<{ code: number | null; stderr: string }> {
  const fd = openSync(out, "w");
  try {
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, [main, "--print-links", ...UNREACHABLE, main], {
        env: { ...process.env, CI: "true", ...env },
        stdio: ["ignore", fd, "pipe"],
        timeout: 5000,
      });
      let stderr = "";
      child.stderr?.on("data", (data: Buffer) => {
        stderr += data.toString();
      });
      child.once("close", (code) => resolve({ code, stderr }));
    });
  } finally {
    closeSync(fd);
  }
}

test("in CI, --print-links into a file goes on to the server check", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-"));
  try {
    const out = join(dir, "links.tsv");
    // A step file that names another file doesn't stop it.
    const { code, stderr } = await runIntoFile(out, { GITHUB_OUTPUT: join(dir, "output") });
    assert.equal(code, 1);
    assert.doesNotMatch(stderr, /In CI/);
    assert.match(stderr, /Can't reach/);
    assert.equal(await readFile(out, "utf8"), "");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("in CI, --print-links into one of GitHub's step files is refused", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-"));
  try {
    const out = join(dir, "step");
    await writeFile(out, "");
    // A hard link is the same file by device and inode under another name.
    await link(out, join(dir, "other"));
    for (const name of STEP_FILES) {
      for (const path of [out, join(dir, "other")]) {
        const { code, stderr } = await runIntoFile(out, { [name]: path });
        assert.equal(code, 2, name);
        assert.equal(stderr, `fidant: ${IN_STEP_FILE}\n`, name);
        assert.equal(await readFile(out, "utf8"), "", name);
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("--help lists --print-links and says -y needs it", async () => {
  const { stdout } = await run(["send", "--help"]);
  assert.match(stdout, /--print-links {8}Print each link on stdout instead of opening the menu,\n/);
  assert.match(stdout, /-y, --no-interactive Don't open the menu \(needs --print-links\)/);
  assert.match(stdout, /several lines:\n\s+pass show db \| fidant send --secret --print-links\n/);
  assert.match(stdout, /one name<TAB>link line per --to/);
});

test("--help says --to repeats and needs --print-links without the menu", async () => {
  const { stdout } = await run(["send", "--help"]);
  assert.match(
    stdout,
    /--to <name> {10}Add a recipient \(repeat for more\)\. Without the menu,\n\s+needs --print-links/,
  );
  assert.doesNotMatch(stdout, /menu only/);
});

test("--help says + adds a recipient while --print-links runs on a terminal", async () => {
  const { stdout } = await run(["send", "--help"]);
  assert.match(stdout, /needs --print-links; on a terminal, \+ adds one\n/);
});

test("fidant browser goes on when the floor check can't reach the origin", async () => {
  const result = await run(["browser", "--no-open", "--wait", "0.02", ...UNREACHABLE, main]);
  assert.match(result.stdout, /^Open this address in your browser:\n/);
  assert.doesNotMatch(result.stderr, /Can't reach|Nothing answers/);
});

test("fidant submit refuses --to and --print-links before anything is read or sent", async () => {
  const { url } = await createRequest("https://127.0.0.1:9");
  for (const [flag, name] of [
    ["--to=Anna", "--to"],
    ["--print-links", "--print-links"],
  ] as const) {
    const result = await run(["submit", url, flag, ...UNREACHABLE, main]);
    assert.equal(result.code, EXIT.usage, flag);
    assert.match(result.stderr, new RegExp(`${name} can't be used with fidant submit`), flag);
    assert.doesNotMatch(result.stderr, /Can't reach/, flag);
    assert.equal(result.stdout, "", flag);
  }
});

test("fidant submit refuses a link that isn't a request link for --origin, before the server is checked", async () => {
  const { url, linkId, publicKey } = await createRequest("https://127.0.0.1:9");
  for (const [link, problem] of [
    ["", /fidant submit takes a request link/],
    [`https://127.0.0.1:9/r/${linkId}#${publicKey}`, /fidant submit takes a request link/],
    [`https://127.0.0.1:9/a/${linkId}#${publicKey}`, /fidant submit takes a request link/],
    [`https://127.0.0.1:9/s/${linkId}#${publicKey.slice(1)}`, /fidant submit takes a request link/],
    // Not an uncompressed point: its first byte isn't 0x04.
    [
      `https://127.0.0.1:9/s/${linkId}#A${publicKey.slice(1)}`,
      /fidant submit takes a request link/,
    ],
    // 65 bytes with a leading 0x04, but no point on P-256.
    [`https://127.0.0.1:9/s/${linkId}#BA${"A".repeat(85)}`, /fidant submit takes a request link/],
    [
      url.replace("127.0.0.1:9", "fidant.se"),
      /for https:\/\/fidant\.se, not https:\/\/127\.0\.0\.1:9: pass --origin https:\/\/fidant\.se/,
    ],
  ] as const) {
    const result = await run(["submit", link, ...UNREACHABLE, main]);
    assert.equal(result.code, EXIT.usage, link);
    assert.match(result.stderr, problem, link);
    assert.doesNotMatch(result.stderr, /Can't reach/, link);
    assert.equal(result.stdout, "", link);
  }
});

test("fidant submit takes a file or a piped secret, opens no menu, and goes on to the floor check", async () => {
  const { url } = await createRequest("https://127.0.0.1:9");
  for (const [args, stdin] of [
    [["submit", url, "-y", ...UNREACHABLE, main], undefined],
    [["submit", url, "--secret", ...UNREACHABLE], "hunter2\n"],
  ] as const) {
    const result = await run([...args], stdin);
    assert.equal(result.code, 1, args.join(" "));
    assert.match(result.stderr, /Can't reach/, args.join(" "));
    // The fingerprint comes only after the floor check.
    assert.doesNotMatch(result.stderr, /Key fingerprint|hunter2/, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("fidant submit --help documents its link and its 2-minute wait", async () => {
  const result = await run(["submit", "--help"]);
  assert.match(result.stdout, /Usage: fidant submit \[options\] <request link> <file>/);
  assert.match(result.stdout, /\(default\n\s+2;/);
});

test("--check without the menu is refused before anything is read or sent", async () => {
  const { url } = await createRequest("https://127.0.0.1:9");
  const NEEDS_MENU = "fidant: --check needs the menu: you confirm each safety number there.\n";
  for (const [args, stdin, stderr] of [
    [["--print-links", ...UNREACHABLE, main], undefined, NEEDS_MENU],
    [["-y", ...UNREACHABLE, main], undefined, NEEDS_MENU],
    // The file is not read: a missing one gets the same refusal.
    [["-y", "--print-links", ...UNREACHABLE, "/nonexistent/fidant-file"], undefined, NEEDS_MENU],
    // A piped secret gets no menu, and is refused before it is read.
    [["--secret", "--print-links", ...UNREACHABLE], "hunter2\n", NEEDS_MENU],
    [["--secret", ...UNREACHABLE], "hunter2\n", NEEDS_FLAG],
    [
      ["submit", url, ...UNREACHABLE, main],
      undefined,
      "fidant: --check can't be used with fidant submit: it sends only to the page that made the request.\n",
    ],
    [
      ["browser", "--no-open", ...UNREACHABLE, main],
      undefined,
      "fidant: --check can't be used with fidant browser: choose that on the send page.\n",
    ],
  ] as const) {
    const result = await run(["--check", ...args], stdin);
    assert.equal(result.code, EXIT.usage, args.join(" "));
    assert.equal(result.stderr, stderr, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("--help lists --check and no longer lists the safety number as a gap", async () => {
  const { stdout } = await run(["send", "--help"]);
  assert.match(stdout, /--check {2,}Give each link a safety number/);
  assert.doesNotMatch(stdout, /No safety number/);
});

test("fidant request refuses the sender's options and a second folder, before the server is checked", async () => {
  for (const [flag, name] of [
    ["--to=Anna", "--to"],
    ["--from=Anna", "--from"],
    ["--secret", "--secret"],
    ["--relay", "--relay"],
    ["--check", "--check"],
    ["--print-links", "--print-links"],
    ["--no-open", "--no-open"],
    ["-y", "-y"],
  ] as const) {
    const result = await run(["request", flag, ...UNREACHABLE]);
    assert.equal(result.code, EXIT.usage, flag);
    assert.match(result.stderr, new RegExp(`${name} can't be used with fidant request`), flag);
    assert.equal(result.stdout, "", flag);
  }
  const two = await run(["request", ".", ".", ...UNREACHABLE]);
  assert.equal(two.code, EXIT.usage);
  assert.match(two.stderr, /name one folder/);
});

test("fidant request needs an existing folder it can write to, and never makes one", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-request-"));
  try {
    const file = join(dir, "file.txt");
    await writeFile(file, "x");
    const locked = join(dir, "locked");
    await mkdir(locked, 0o500);
    for (const [folder, problem] of [
      [join(dir, "missing"), /no such file or directory/],
      [file, /is not a folder/],
      // root can write anywhere, so the mode alone proves nothing there.
      ...(process.getuid?.() === 0 ? [] : [[locked, /permission denied/] as const]),
    ] as const) {
      const result = await run(["request", folder, ...UNREACHABLE]);
      assert.equal(result.code, EXIT.usage, folder);
      assert.match(result.stderr, problem, folder);
      assert.doesNotMatch(result.stderr, /Can't reach/, folder);
      assert.equal(result.stdout, "", folder);
    }
    await assert.rejects(stat(join(dir, "missing")), "the folder is never made");
    const ok = await run(["request", dir, ...UNREACHABLE]);
    assert.equal(ok.code, EXIT.error);
    assert.match(ok.stderr, /Can't reach/, "a good folder goes on to the floor check");
    assert.equal(ok.stdout, "", "no request link before the floor check");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("--help lists fidant request, and its own --help its options", async () => {
  const overview = await run(["--help"]);
  assert.match(overview.stdout, /\n {2}request \[<folder>\] +/);
  const { stdout } = await run(["request", "--help"]);
  assert.match(stdout, /^Usage: fidant request \[options\] \[<folder>\]\n/);
  for (const option of ["--origin", "--signaling", "--wait", "--help"]) {
    assert.match(stdout, new RegExp(`\n {2}(-h, )?${option} `), option);
  }
  for (const option of ["--to", "--from", "--relay", "--secret", "--print-links"]) {
    assert.doesNotMatch(stdout, new RegExp(`${option}\\b`), option);
  }
});
