import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createRequest } from "@fidant/transfer/request";
import { EXIT } from "./exit-codes.ts";
import { main, NEEDS_FLAG, run, UNREACHABLE } from "./run-main.ts";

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
    [["--nonsense", main], /argument 1 after "fidant" isn't an option/, "fidant"],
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
    [["send", "--group", main], /--group is an option of fidant request/],
    [["--group", "--print-links", main], /--group is an option of fidant request/],
    [["submit", "--group", "link", main], /--group is an option of fidant request/],
    [["browser", "--group", main], /--group is an option of fidant request/],
    [
      ["send", "--max-size", "5MB", main],
      /--max-size is an option of fidant request and fidant receive\.\n$/,
    ],
    [
      ["--max-size=", "--print-links", main],
      /--max-size is an option of fidant request and fidant receive\.\n$/,
    ],
    [
      ["submit", "--max-size", "5MB", "link", main],
      /--max-size is an option of fidant request and fidant receive\.\n$/,
    ],
    [
      ["browser", "--max-size", "5MB", main],
      /--max-size is an option of fidant request and fidant receive\.\n$/,
    ],
    [["send", "--stop-after", "8", main], /--stop-after is an option of fidant request\.\n$/],
    [["submit", "--stop-after=8", "link"], /--stop-after is an option of fidant request\.\n$/],
    [["browser", "--stop-after=8", main], /--stop-after is an option of fidant request\.\n$/],
    [["send", "--file", "Private label", main], /--file is an option of fidant request\.\n$/],
    [["--file=Private label", main], /--file is an option of fidant request\.\n$/],
    [["submit", "--file=Private label", "link"], /--file is an option of fidant request\.\n$/],
    [["browser", "--file=Private label", main], /--file is an option of fidant request\.\n$/],
    [["send", "--text=Private label", main], /--text is an option of fidant request\.\n$/],
    [["submit", "--choice=Private label", "l"], /--choice is an option of fidant request\.\n$/],
    [["send", "--template=Private label", main], /--template is an option of fidant request\.\n$/],
    [
      ["send", "--text=Private label", "--bogus", main],
      /^fidant: argument 3 after "fidant" isn't an option of the CLI\. It isn't shown in case it is a secret\./,
    ],
    [["--multi-choice=Private label"], /--multi-choice is an option of fidant request\.\n$/],
  ] as const) {
    const result = await run([...args]);
    assert.equal(result.code, 2, args.join(" "));
    assert.match(result.stderr, problem, args.join(" "));
    assert.doesNotMatch(result.stderr, /Private label/, args.join(" "));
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
    [["--answer", url, main], /argument 1 after "fidant" isn't an option/],
    [["--browser", "--no-open", main], /argument 1 after "fidant" isn't an option/],
    [["send", "--browser", main], /argument 2 after "fidant" isn't an option/],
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
    [["--nonsense", main], /argument 1 after "fidant" isn't an option/],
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
