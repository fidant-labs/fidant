import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRequest } from "@fidant/transfer/request";
import { EXIT } from "./exit-codes.ts";
import { REFUSALS } from "./file-problem.ts";
import { main, NEEDS_FLAG, run, SECRET_ARGUMENT, UNREACHABLE } from "./run-main.ts";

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
    execFile(process.execPath, [main, "send", "--help"], { timeout: 30_000 }, (_error, stdout) =>
      resolve(stdout),
    );
  });
  assert.match(result, /--from <name>/);
  assert.doesNotMatch(result, /No sender's name/);
});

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
  const { url } = await createRequest("https://127.0.0.1:9");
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
      [
        ["--secret", main, refused],
        `fidant: a file given with --secret can't be sent; ${unnamed}. ${REFUSALS.unsafe}\n`,
      ],
      [["--secret", ...Array<string>(10).fill("hunter2")], undefined],
    ] as const) {
      const label = args.join(" ");
      for (const output of [[], ["-y", "--print-links"], ["submit", url]]) {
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

test("fidant browser still takes one file", async () => {
  const result = await run(["browser", "--no-open", main, main, ...UNREACHABLE]);
  assert.equal(result.code, EXIT.usage);
  assert.match(result.stderr, /name one file/);
});

test("--secret refuses a mistyped secret that looks like an option without showing it", async () => {
  for (const args of [
    ["--secret", "--hunter2"],
    ["--secret", "-xyz"],
    ["-xyz", "--secret"],
    ["--secret", "--hunter2=pw"],
    ["--secret", "--from"],
    ["submit", "https://127.0.0.1:9/s/x", "--secret", "--hunter2"],
  ]) {
    const result = await run([...args, ...UNREACHABLE], "piped\n");
    const label = args.join(" ");
    assert.equal(result.code, 2, label);
    assert.equal(
      result.stderr,
      `fidant: an option or its value wasn't understood, and with --secret it isn't shown in case it is the secret: pipe the secret in, or type it at the prompt. ${args[0] === "submit" ? "fidant submit" : "fidant"} --help lists the options.\n`,
      label,
    );
    assert.equal(result.stdout, "", label);
  }
});

test("no command shows an option it doesn't know, or the value of one it can't read", async () => {
  for (const command of [[], ["send"], ["submit"], ["browser"], ["request"], ["receive"]]) {
    for (const [given, says] of [
      [["--hunter2"], "option"],
      [["--hunter2=hunter2"], "option"],
      [["--origin", "https://127.0.0.1:1", "--hunter2"], "option"],
      [["-qhunter2"], "option"],
      [["-y=hunter2"], "option"],
      [["--wait", "--hunter2"], "--wait"],
      [["--no-interactive=hunter2"], "--no-interactive"],
      [["--wait=hunter2", "--origin=https://127.0.0.1:1", main], ""],
      [["--origin=hunter2", main], ""],
      [["--signaling=hunter2", "--origin=https://127.0.0.1:1", main], ""],
    ] as const) {
      const args = [...command, ...given];
      const result = await run(args);
      const label = args.join(" ");
      assert.equal(result.code, 2, label);
      assert.doesNotMatch(result.stderr + result.stdout, /hunter2|-q\b|'-='/, label);
      if (command[0] !== "receive") {
        assert.ok(result.stderr.includes(says), label);
      }
    }
  }
});

test("an option the CLI doesn't know is told by its place on the command line", async () => {
  for (const [args, place] of [
    [["--hunter2", main], 1],
    [["-yq", main], 1],
    [["send", "--to", "Anna", main, "--hunter2"], 5],
    [["--print-links", "browser", "--hunter2=x"], 3],
  ] as const) {
    const result = await run([...args]);
    assert.ok(
      result.stderr.startsWith(
        `fidant: argument ${place} after "fidant" isn't an option of the CLI. It isn't shown in case it is a secret. A file whose name starts with - goes after --.\n\nUsage: `,
      ),
      args.join(" "),
    );
  }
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

test("several --secret take no pipe, and count as items", async () => {
  const args = ["--secret", "--secret", "--print-links", ...UNREACHABLE];
  const piped = await run(args, "hunter2\n");
  assert.equal(piped.code, EXIT.usage);
  assert.equal(
    piped.stderr,
    "fidant: a pipe holds one secret: give --secret once, or type each secret at its prompt.\n",
  );
  const many = await run([...Array<string>(11).fill("--secret"), ...args], "hunter2\n");
  assert.equal(many.code, EXIT.usage);
  assert.match(many.stderr, /send at most 10 items at once, each --secret included\./);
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
