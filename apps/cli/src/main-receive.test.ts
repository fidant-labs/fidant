import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLink } from "@fidant/transfer/link";
import { createRequest } from "@fidant/transfer/request";
import { EXIT } from "./exit-codes.ts";
import { main, run, UNREACHABLE } from "./run-main.ts";
import { NOT_A_SEND_LINK } from "./send-link.ts";

// A key after -y is read as a folder name only when it doesn't start with "-".
let link = createLink("https://127.0.0.1:9");
while (link.secret.startsWith("-")) {
  link = createLink("https://127.0.0.1:9");
}
const { url, linkId, secret } = link;
const GIVEN =
  "What you gave isn't shown in case it is the link: paste that at the prompt or pipe it in, never as an argument.";

test("fidant receive refuses what may be part of a link anywhere on the command line before any request, and shows none of it", async () => {
  const place = (reason: string) =>
    `can't save in the place you named: no such file or directory (${reason}). ${GIVEN}`;
  const option = `fidant receive doesn't take an option you gave, or its value. ${GIVEN} fidant receive --help lists the options.`;
  const origin = "--origin must be an https:// origin, like https://fidant.se";
  const signaling =
    "--signaling must be a wss:// address ending in /signal, like wss://fidant.se/signal";
  const wait = "--wait must be at least 1 second and at most 35791 minutes";
  const size = "--max-size must be a number and a unit (B, kB, MB, GB or TB), like 500MB";
  const one = `name one folder and nothing else. ${GIVEN}`;
  // A link that lost its "#" and half its key: its ID runs into the rest, so main.ts lets it by, but
  // it is not to be shown.
  const mangled = url.replace(`#${secret}`, secret.slice(0, 20));
  for (const [args, message] of [
    [[mangled], place("ENOENT")],
    [["--", mangled], place("ENOENT")],
    [["-y", secret], place("ENOENT")],
    [[".", mangled], one],
    [[mangled, "."], one],
    [["--link", mangled], option],
    [[`--link=${mangled}`], option],
    [[`--${secret}`], option],
    [[`-${secret}`], option],
    [[`-y=${mangled}`], option],
    [[`--no-interactive=${mangled}`], option],
    [[`--secret=${mangled}`], option],
    [["--origin", mangled], origin],
    [[`--origin=${mangled}`], origin],
    [["--signaling", mangled], signaling],
    [["--wait", mangled], wait],
    [["--max-size", mangled], size],
    [["--max-size", "500"], size],
    [["--max-size="], size],
    [["--max-size"], option],
    [["--max-size", "-1MB"], option],
  ] as const) {
    const label = args.join(" ").replaceAll(mangled, "<broken link>").replaceAll(secret, "<key>");
    // A good link on stdin too: were the arguments let through, the run would go on to the server.
    const result = await run(["receive", ...UNREACHABLE, ...args], url);
    assert.equal(result.stderr, `fidant: ${message}\n`, label);
    assert.equal(result.code, EXIT.usage, label);
    assert.equal(result.stdout, "", label);
    const said = result.stdout + result.stderr;
    assert.ok(!said.includes(secret) && !said.includes(linkId), label);
  }
});

test("a send link given as an argument to any command is refused before any request, and no part of it is shown", async () => {
  const LOOKS =
    "fidant: that looks like a send link, which holds its key, so it isn't shown. Run fidant receive and paste the link at its prompt, or pipe it in.\n";
  const request = (await createRequest("https://127.0.0.1:9")).url;
  const bare = url.replace("https://127.0.0.1:9", "fidant.se");
  const elsewhere = url.replace("https://127.0.0.1:9", "https://files.example");
  for (const args of [
    ["send", "--print-links", url],
    ["send", "--print-links", "--to", url, main],
    ["send", "--print-links", "--", url],
    ["--print-links", url],
    ["--print-links", `--from=${url}`, main],
    ["--print-links", `'${elsewhere}'`],
    ["submit", request, url],
    ["submit", request, "--pick", url],
    ["request", url],
    ["request", "--file", url],
    ["receive", url],
    ["receive", "--origin", url],
    ["receive", `  ${url}\n`],
    ["browser", bare],
    ["browser", "--wait", url, main],
    ["browser", "--no-open", "--", url],
    ["--print-links", url.replace("#", "#e.abc123.")],
  ]) {
    // Without the check, several of these quote the link: "cannot read <link>", "can't save in <link>".
    const label = args.join(" ").replaceAll(linkId, "<id>").replaceAll(secret, "<key>");
    const result = await run([...UNREACHABLE, ...args]);
    assert.equal(result.stderr, LOOKS, label);
    assert.equal(result.code, EXIT.usage, label);
    assert.equal(result.stdout, "", label);
  }
  // Forms that a check on `/r/<id>#` missed, and that fidant send and fidant browser then quoted in
  // "cannot read <path>": links a browser opens, and typos of one. A fresh ID and key, so a leak of
  // either is found in the output whatever its case.
  const random = (bytes: number) =>
    Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
  const id = random(16);
  const key = random(32);
  const forms = [
    `https://fidant.se/r/${id}/#${key}`,
    `https://fidant.se/r/${id}?x=1#${key}`,
    `https://fidant.se/r/${id}\n#${key}`,
    `https://fidant.se\\r\\${id}#${key}`,
    `https://fidant.se/r/./${id}#${key}`,
    `https://fidant.se/r/${id}%23${key}`,
    `https://fidant.se/R/${id}#${key}`,
    `https://fidant.se/r/${id}#${key}`.toUpperCase(),
    `https://fidant.se/%72/${id}#${key}`,
    `https://fidant.se/r/${id}＃${key}`,
    `https://fidant.se/r/${id} #${key}`,
    `https://fidant.se/r/${id}${key}`,
  ];
  for (const form of forms) {
    for (const command of [["send", "--print-links"], ["--print-links"], ["browser"]]) {
      const label = `${command.join(" ")} ${JSON.stringify(form.replaceAll(id, "<id>").replaceAll(key, "<key>"))}`;
      const result = await run([...UNREACHABLE, ...command, form]);
      assert.equal(result.stderr, LOOKS, label);
      assert.equal(result.code, EXIT.usage, label);
      assert.equal(result.stdout, "", label);
      const output = (result.stdout + result.stderr).toLowerCase();
      assert.ok(!output.includes(id.toLowerCase()) && !output.includes(key.toLowerCase()), label);
    }
  }
  // A request link, a sha256 file name, a path with /r/ and # in it and one with /r/, 22 characters
  // and a `.` are no send link: each goes
  // on to the command, which here can't read the file and says so.
  const sha = "a".repeat(64);
  for (const [args, said] of [
    [["submit", request, "--pick", "1", sha], "a file given with --pick can't be read"],
    [["--print-links", sha], sha],
    [["--print-links", "notes/r/draft#2.txt"], "notes/r/draft#2.txt"],
    [["--print-links", `photos/r/${"b".repeat(22)}.jpg`], `${"b".repeat(22)}.jpg`],
  ] as const) {
    const result = await run([...UNREACHABLE, ...args]);
    assert.ok(result.stderr.includes(said), `${args.join(" ")}: ${result.stderr}`);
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
    "--stop-after=8",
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
      "The send link is for https://files.example, not https://127.0.0.1:9. That is another site, which would then serve the transfer: pass --origin https://files.example only if you trust it.",
    ],
  ] as const) {
    const result = await run(["receive", ...UNREACHABLE], stdin);
    assert.equal(result.stderr, `fidant: ${message}\n`);
    assert.equal(result.code, EXIT.usage);
    assert.equal(result.stdout, "");
  }
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-receive-"));
  try {
    for (const args of [[], ["-y"], ["--wait", "1"], ["--max-size", "500mb"], [dir]]) {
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
    // stdin is the file itself, opened as a shell's < or 0> would.
    const from = async (name: string, flags: "r" | "w") => {
      const file = await open(join(dir, name), flags);
      try {
        const child = spawn(process.execPath, [main, "receive", ...UNREACHABLE], {
          cwd: dir,
          timeout: 30_000,
          stdio: [file.fd, "ignore", "pipe"],
        });
        let stderr = "";
        child.stderr?.on("data", (data: Buffer) => {
          stderr += data;
        });
        const [code] = await once(child, "close");
        return `${code}: ${stderr}`;
      } finally {
        await file.close();
      }
    };
    assert.match(await from("link.txt", "r"), /^1: fidant: (Can't reach|Nothing answers at) /);
    // Open for writing only.
    assert.match(await from("out.txt", "w"), /^2: fidant: can't read the link: .*\(EBADF\)\n$/);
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
      execFile("sh", ["-c", `${script} < /dev/null`], { timeout: 30_000 }, (error) =>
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
    ["--max-size", "--no-interactive", "--origin", "--signaling", "--wait", "--help"],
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
