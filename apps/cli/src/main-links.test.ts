import assert from "node:assert/strict";
import { link, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { IN_STEP_FILE, STEP_FILES } from "./link-output.ts";
import { main, NEEDS_FLAG, run, runIntoFile, UNREACHABLE } from "./run-main.ts";

test("every help ends with the documentation link, lists no exit codes and fits in 80 columns", async () => {
  for (const command of [[], ["send"], ["receive"], ["request"], ["submit"], ["browser"]]) {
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
  for (const command of [[], ["send"], ["receive"], ["request"], ["submit"], ["browser"]]) {
    const { stdout } = await run([...command, "--help"]);
    assert.match(stdout, /^(Sends a file[\s\S]*\n)?Usage: fidant /, command.join(" "));
    assert.doesNotMatch(stdout, /FIDANT_TEST|STALL_MS|SETUP_TIMEOUT/i, command.join(" "));
  }
});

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
