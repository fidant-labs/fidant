import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseArgs } from "node:util";
import { type Field, type Template, templateFragment } from "@fidant/transfer/form";
import { createRequest } from "@fidant/transfer/request";
import { EXIT } from "./exit-codes.ts";
import { REFUSALS } from "./file-problem.ts";
import { main, NEEDS_FLAG, run, UNREACHABLE } from "./run-main.ts";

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
    [`https://127.0.0.1:9/r/${linkId}#${publicKey}`, /looks like a send link/],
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
      /for https:\/\/fidant\.se, not https:\/\/127\.0\.0\.1:9\. That is another site, .*: pass --origin https:\/\/fidant\.se only/,
    ],
  ] as const) {
    const result = await run(["submit", link, ...UNREACHABLE, main]);
    assert.equal(result.code, EXIT.usage, link);
    assert.match(result.stderr, problem, link);
    assert.doesNotMatch(result.stderr, /Can't reach/, link);
    assert.equal(result.stdout, "", link);
  }
});

test("fidant submit takes files, a piped secret or both, opens no menu, and goes on to the floor check", async () => {
  const { url } = await createRequest("https://127.0.0.1:9");
  for (const [args, stdin] of [
    [["submit", url, "-y", ...UNREACHABLE, main], undefined],
    [["submit", url, main, main, ...UNREACHABLE], undefined],
    [["submit", url, "--secret", ...UNREACHABLE], "hunter2\n"],
    [["submit", url, main, "--secret", main, ...UNREACHABLE], "hunter2\n"],
    [["submit", url, "--pick", "Salad", ...UNREACHABLE], undefined],
    [["submit", url, "--pick=Salad", "--secret", "--pick", "Soup", main, ...UNREACHABLE], "pw\n"],
  ] as const) {
    const result = await run([...args], stdin);
    assert.equal(result.code, 1, args.join(" "));
    assert.match(result.stderr, /Can't reach/, args.join(" "));
    // The fingerprint comes only after the floor check.
    assert.doesNotMatch(result.stderr, /Key fingerprint|hunter2|Salad|Soup/, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("fidant submit --help documents its link and its 2-minute wait", async () => {
  const result = await run(["submit", "--help"]);
  assert.match(result.stdout, /Usage: fidant submit \[options\] <request link> <file>\.\.\.\n/);
  assert.match(
    result.stdout,
    /\n {7}fidant submit \[options\] <request link> \[<file>\.\.\.\] --secret\n/,
  );
  assert.match(result.stdout, /\(default\n\s+2;/);
});

test("fidant submit --help says how to answer a list, where --pick leaves the pick and what -y does", async () => {
  const { stdout } = await run(["submit", "--help"]);
  assert.match(stdout, /\n {7}fidant submit .* --pick <answer>\.\.\.\n/);
  const text = stdout.replace(/\s+/g, " ");
  for (const said of [
    "the exact text of an option; one --pick per list, in the order the request asks",
    "put them in one --pick, one per line",
    "stays in the shell's history",
    "process list",
    "On a terminal, leave --pick out",
    "-y, --no-interactive Don't ask for a pick",
  ]) {
    assert.ok(text.includes(said), said);
  }
  assert.doesNotMatch(text, /in a browser/);
});

test("--pick with any other command is refused before anything is read or sent, and not repeated", async () => {
  for (const args of [
    ["send", "--pick", "Soup", main],
    ["--pick=Soup", main],
    ["--pick", "Soup"],
    ["browser", "--no-open", "--pick", "Soup", main],
  ]) {
    const result = await run([...args, ...UNREACHABLE]);
    assert.equal(result.code, EXIT.usage, args.join(" "));
    assert.equal(result.stderr, "fidant: --pick is an option of fidant submit.\n", args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("a --pick value may hold a line break, a comma or a =, or start with a dash after a =", async () => {
  const values = ["Wed\nMon", "a,b", "a=b", "-x", "--secret=x", ""];
  const given = values.map((value) => `--pick=${value}`);
  // As main.ts's OPTIONS has it: the values arrive whole.
  const options = { pick: { type: "string", multiple: true } } as const;
  assert.deepEqual(parseArgs({ args: given, options }).values.pick, values);
  const spaced = values.slice(0, 3).flatMap((value) => ["--pick", value]);
  assert.deepEqual(parseArgs({ args: spaced, options }).values.pick, values.slice(0, 3));
  const { url } = await createRequest("https://127.0.0.1:9");
  for (const args of [given, spaced]) {
    const result = await run(["submit", url, ...args, ...UNREACHABLE]);
    assert.equal(result.code, EXIT.error);
    assert.match(result.stderr, /Can't reach/);
  }
});

test("beside --pick no error names a file, or shows an option or a value it doesn't understand", async () => {
  const { url } = await createRequest("https://127.0.0.1:9");
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-pick-"));
  try {
    const refused = join(dir, "salad   pie.txt");
    await writeFile(refused, "x");
    const unnamed = "it isn't named in case it is part of a pick that needs quotes";
    const unshown =
      /^fidant: an option or its value wasn't understood, and with --pick it isn't shown .* fidant submit --help lists the options\.\n$/;
    for (const [args, code, stderr] of [
      [
        ["--pick", "Soup", "and", "salad"],
        1,
        `a file given with --pick can't be read; ${unnamed}.`,
      ],
      [
        ["--pick=Soup", join(dir, "salad")],
        1,
        `a file given with --pick can't be read; ${unnamed}.`,
      ],
      [["--pick", "Soup", dir], 1, `something given with --pick is not a file; ${unnamed}.`],
      [
        ["--pick", "Soup", main, refused],
        1,
        `a file given with --pick can't be sent; ${unnamed}. ${REFUSALS.unsafe}`,
      ],
      [["--pick", "Soup", "--hotsauce"], 2, unshown],
      [["--hotsauce=salad", "--pick=Soup"], 2, unshown],
      [["--pick", "-salad"], 2, unshown],
      [["--pick=Soup", "-salad"], 2, unshown],
      [["--pick=Soup", "--from"], 2, unshown],
      [["--pick=Soup", ...Array<string>(10).fill("salad")], 2, /^fidant: send at most 10 items at/],
      [[..."abcdefghijk"].map(() => "--pick=Soup"), 2, /^fidant: send at most 10 items at/],
    ] as const) {
      const label = args.join(" ");
      const result = await run(["submit", url, ...args, ...UNREACHABLE]);
      assert.equal(result.code, code, label);
      if (typeof stderr === "string") {
        assert.equal(result.stderr, `fidant: ${stderr}\n`, label);
      } else {
        assert.match(result.stderr, stderr, label);
      }
      assert.doesNotMatch(result.stderr, /soup|salad|hotsauce/i, label);
      assert.equal(result.stdout, "", label);
    }
    // The first word of an unquoted pick can also stand where the request link goes.
    const misplaced = await run(["submit", "--pick", "Soup", "and", "salad", ...UNREACHABLE]);
    assert.equal(misplaced.code, EXIT.usage);
    assert.doesNotMatch(misplaced.stderr, /soup|salad/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("--from is checked beside only a pick, before the server is checked", async () => {
  const { url } = await createRequest("https://127.0.0.1:9");
  const from = "x".repeat(101);
  const result = await run(["submit", url, "--pick", "Soup", "--from", from, ...UNREACHABLE]);
  assert.equal(result.code, EXIT.usage);
  assert.match(result.stderr, /Your name is too long/);
});

test("fidant submit with nothing to send and nobody to ask is a usage error before any request", async () => {
  const { url } = await createRequest("https://127.0.0.1:9");
  for (const args of [[], ["-y"]]) {
    const result = await run(["submit", url, ...args, ...UNREACHABLE]);
    assert.equal(result.code, EXIT.usage);
    assert.match(result.stderr, /^fidant: name the file to send\.\n\nUsage: fidant submit /);
    assert.doesNotMatch(result.stderr, /Can't reach/);
  }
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
    ["--pick=Soup", "--pick"],
    ["--relay", "--relay"],
    ["--print-links", "--print-links"],
    ["--no-open", "--no-open"],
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

test("fidant request --check needs a terminal, before the server is checked or a link is made", async () => {
  for (const flags of [["--check"], ["--check", "-y"]]) {
    const result = await run(["request", ...flags, ...UNREACHABLE]);
    assert.equal(result.code, EXIT.usage);
    assert.equal(
      result.stderr,
      "fidant: --check needs a terminal on stdin and stderr, and fidant request in its foreground: you confirm the safety number there.\n",
    );
    assert.equal(result.stdout, "");
  }
});

test("fidant request refuses --check with --group, whose links have no safety number", async () => {
  const result = await run(["request", "--group", "--check", ...UNREACHABLE]);
  assert.equal(result.code, EXIT.usage);
  assert.equal(
    result.stderr,
    "fidant: --check can't be used with --group: a group link has no safety number.\n",
  );
  assert.equal(result.stdout, "");
});

test("fidant request refuses a --max-size over what a group link takes", async () => {
  const result = await run(["request", "--group", "--max-size", "34MB", ...UNREACHABLE]);
  assert.equal(result.code, EXIT.usage);
  assert.equal(
    result.stderr,
    "fidant: --max-size can be at most 33.5MB with --group, which takes at most 32 MiB for each submission.\n",
  );
  assert.equal(result.stdout, "");
});

/**
 * Stands in for the server's floor and for the run itself, in the CLI's own process: it prints these
 * of the run's options as JSON. `first` runs before the CLI.
 */
const stubRun = (options: string, first = "") => {
  const preload = `
    import { registerHooks } from "node:module";
    ${first}
    globalThis.fetch = async () => Response.json({ minimum: "0.0.1", current: "0.0.1" });
    registerHooks({
      load: (url, context, next) =>
        url.endsWith("/request-command.ts")
          ? {
              format: "module",
              shortCircuit: true,
              source: "export const runRequest = async ({ ${options} }) => (console.log(JSON.stringify({ ${options} })), 0);",
            }
          : next(url, context),
    });`;
  return { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(preload)}` };
};
const SIGNALING = ["--signaling", "wss://127.0.0.1:9/signal"];

test("fidant request hands --max-size in bytes and --stop-after as a number to the run", async () => {
  const env = stubRun("group, maxSize, stopAfter");
  for (const [flags, given] of [
    [
      ["--group", "--max-size", "300kB", "--stop-after", "8"],
      { group: true, maxSize: 300_000, stopAfter: 8 },
    ],
    [["--group"], { group: true }],
    [["--max-size", "40MB"], { group: false, maxSize: 40_000_000 }],
  ] as const) {
    const result = await run(["request", ...flags, ...UNREACHABLE, ...SIGNALING], undefined, env);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), given);
  }
});

test("fidant request takes --stop-after only with --group, and only a whole number from 1 to 100", async () => {
  const alone = await run(["request", "--stop-after", "8", ...UNREACHABLE]);
  assert.equal(alone.code, EXIT.usage);
  assert.equal(
    alone.stderr,
    "fidant: --stop-after needs --group: without it, the link takes one submission.\n",
  );
  for (const number of ["0", "101", "1.5", "08", "1e1", " 8", "eight", "-1", ""]) {
    const result = await run(["request", "--group", `--stop-after=${number}`, ...UNREACHABLE]);
    assert.equal(result.code, EXIT.usage, number);
    assert.equal(
      result.stderr,
      "fidant: --stop-after must be a whole number from 1 to 100.\n",
      number,
    );
    assert.equal(result.stdout, "", number);
  }
});

test("fidant request refuses a --max-size it can't read, before the server is checked", async () => {
  for (const size of ["500", "0B", "-1MB", "5MiB", "1e3MB", "1,5GB", ""]) {
    const result = await run(["request", `--max-size=${size}`, ...UNREACHABLE]);
    assert.equal(result.code, EXIT.usage, size);
    assert.equal(
      result.stderr,
      "fidant: --max-size must be a number and a unit (B, kB, MB, GB or TB), like 500MB\n",
      size,
    );
    assert.equal(result.stdout, "", size);
  }
  // parseArgs takes neither a missing value nor one that looks like an option.
  for (const args of [["--max-size"], ["--max-size", "-1MB"]]) {
    const result = await run(["request", ...UNREACHABLE, ...args]);
    assert.equal(result.code, EXIT.usage, args.join(" "));
    assert.match(result.stderr, /^fidant: Option '--max-size/, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
});

test("fidant request refuses --max-size with --secret", async () => {
  const result = await run(["request", "--secret", "--max-size", "5MB", ...UNREACHABLE]);
  assert.equal(result.code, EXIT.usage);
  assert.equal(
    result.stderr,
    "fidant: --max-size can't be used with --secret: a secret is at most 32 KiB.\n",
  );
  assert.equal(result.stdout, "");
});

test("fidant request refuses a bad --file label by its place, or too many, and never shows a label", async () => {
  const bad = (place: number) =>
    `fidant: --file ${place} isn't a label the form can show: use 1 to 60 ordinary characters.\n`;
  for (const [labels, message] of [
    [["  "], bad(1)],
    [["Secret one", `Secret ${"x".repeat(54)}`], bad(2)],
    [["Secret\ttwo"], bad(1)],
    [["Secret \u202e two"], bad(1)],
    [["Secret   two"], bad(1)],
    [
      Array<string>(11).fill("Secret"),
      "fidant: a request takes at most 10 fields: --file, --text, --choice and --multi-choice together.\n",
    ],
  ] as const) {
    const result = await run([
      "request",
      ...labels.map((label) => `--file=${label}`),
      ...UNREACHABLE,
    ]);
    assert.equal(result.code, EXIT.usage, message);
    assert.equal(result.stderr, message);
    assert.equal(result.stdout, "");
  }
});

test("fidant request never shows a label or an option of a field in a usage error", async () => {
  const folder =
    "can't save in the place you named: no such file or directory (ENOENT). It isn't named in case it is part of a label. Put each label in straight quotes (\").\n";
  const count = /^fidant: name one folder\. Put each label in straight quotes \("\)\.\n\nUsage: /;
  const parse = (place: number) =>
    new RegExp(
      `^fidant: argument ${place} after "fidant" isn't an option of the CLI\\. It isn't shown in case it is part of a label: put a template link, .* in straight quotes \\("\\), `,
    );
  for (const [args, stderr] of [
    [["--text="], "--text 1 isn't a label the form can show: use 1 to 60 ordinary characters.\n"],
    [
      ["--choice=Hunter2 size"],
      '--choice 1 needs its options: write the label on the first line and one option on each line after it, with real line breaks, not \\n, all in one pair of straight quotes (").\n',
    ],
    [["--choice", "Hunter2", "hunter2", "S"], /^fidant: --choice 1 needs its options: /],
    [["--text", "My", "hunter2", "hunter2"], count],
    [["--file", "My", "hunter2", "hunter2"], count],
    [["--text", "My", "hunter2"], folder],
    [["--choice", "Size\nS", "hunter2"], folder],
    [
      ["--text", "Hunter2 code", main],
      "the place you named is not a folder. It isn't named in case it is part of a label. Put each label in straight quotes (\").\n",
    ],
    [
      ["--text=Hunter2", "--max-size=5MB"],
      "--max-size is for files, and this request asks for none: add --file.\n",
    ],
    [
      ["--choice=Hunter2\nS", "--group", "--stop-after=8", "--max-size=5MB"],
      "--max-size is for files, and this request asks for none: add --file.\n",
    ],
    [
      ["--multi-choice=Hunter2\nS", "--secret"],
      "--secret can't be used with --multi-choice: to ask for a secret beside other things, or under a label of its own, use --text.\n",
    ],
    [["--text", "-hunter2"], /^fidant: Option '--text' argument is ambiguous\./],
    [["--text", "IBAN", "--hunter2"], parse(4 + UNREACHABLE.length)],
    [["--file=ID", "-hunter2"], parse(3 + UNREACHABLE.length)],
    [["--multi-choice", "-hunter2\nS"], /^fidant: Option '--multi-choice' argument is ambiguous\./],
    [
      Array.from({ length: 40 }, (_, i) => `hunter2 ${"名".repeat(20)}${i}`).reduce<string[]>(
        ([flag], option) => [`${flag}\n${option}`],
        ["--choice=Hunter2"],
      ),
      "The labels, the options and your name are too long together. Shorten or remove some.\n",
    ],
  ] as const) {
    const result = await run(["request", ...UNREACHABLE, ...args]);
    assert.equal(result.code, EXIT.usage, args[0]);
    assert.doesNotMatch(result.stderr, /hunter2/i);
    assert.equal(result.stdout, "");
    if (typeof stderr === "string") {
      assert.equal(result.stderr, `fidant: ${stderr}`);
    } else {
      assert.match(result.stderr, stderr);
    }
  }
  for (const args of [
    ["--text=IBAN", "--file", "ID", "--choice", "Size\nS\nM", "--group", "--max-size=5MB"],
    ["--multi-choice=Days\nMon\nTue", "."],
    ["--text=IBAN", "--group", "--stop-after=8", "."],
  ]) {
    const ok = await run(["request", ...args, ...UNREACHABLE]);
    assert.equal(ok.code, EXIT.error);
    assert.match(ok.stderr, /Can't reach/, "a good form goes on to the floor check");
  }
});

const TEMPLATE_FIELDS: Field[] = [
  { kind: "text", label: "Hunter2" },
  { kind: "choice", label: "Size", multi: true, options: ["Hunter3", "M"] },
];
/** A template link for the origin that UNREACHABLE names. */
const templateLink = (template: Partial<Template> = {}) =>
  `${UNREACHABLE[1]}/request${templateFragment({ fields: TEMPLATE_FIELDS, group: false, ...template })}`;

test("fidant request refuses a template it can't use, before the server is checked, and shows none of it", async () => {
  const link = templateLink();
  const group = templateLink({ group: true, max: 8 });
  for (const [args, stderr] of [
    [["--template", "hunter2"], /^fidant: --template takes a template link, /],
    [["--template", link.slice(0, -5)], /^fidant: the template link can't be read: /],
    [["--template", link, "--file=ID"], /^fidant: --template can't be used with --file: /],
    [["--template", link, "--secret"], /^fidant: --template can't be used with --secret: /],
    [["--template", link, "--max-size=5MB"], /^fidant: .* this request asks for none\.\n$/],
    [["--template", link, "--stop-after=5"], /^fidant: --stop-after needs --group: /],
    [["--template", group], /^fidant: this template is for a group: .* Add --group to go on\.\n$/],
    [["--template", link, "--hunter2"], /^fidant: argument 6 after "fidant" isn't an option /],
    [["--template", link, "hunter2"], /^fidant: can't save in the place you named: no such file /],
    [[link], /^fidant: that is a template link, .* fidant request, after --template, /],
    [
      ["--template", link.replace(/^https:\/\/[^/]+/, "https://other.example")],
      /^fidant: The template link is for https:\/\/other\.example, not .*another site.*: pass --origin https:\/\/other\.example /,
    ],
  ] as const) {
    const result = await run(["request", ...UNREACHABLE, ...args]);
    assert.equal(result.code, EXIT.usage, `${stderr}`);
    assert.match(result.stderr, stderr);
    assert.doesNotMatch(result.stderr, /hunter/i);
    assert.equal(result.stdout, "");
  }
  for (const args of [
    ["--template", link, "."],
    ["--template", link, "--group", "--stop-after=5"],
    ["--template", group, "--group", "--from=Anna"],
  ]) {
    const ok = await run(["request", ...UNREACHABLE, ...args]);
    assert.equal(ok.code, EXIT.error);
    assert.match(ok.stderr, /Can't reach/, "a good template goes on to the floor check");
    assert.doesNotMatch(ok.stderr, /hunter/i, "no terminal, so no log gets its words");
  }
});

test("fidant request says that options start with two hyphens when a chat made them one long dash", async () => {
  for (const args of [
    ["\u2014text", "Hunter2 code"],
    ["\u2013group", "--stop-after=8"],
    ["\u2014template", templateLink()],
    ["--text=Hunter2", "\u2014file", "Hunter3"],
  ]) {
    const result = await run(["request", ...UNREACHABLE, ...args]);
    assert.equal(result.code, EXIT.usage);
    assert.equal(
      result.stderr,
      "fidant: options start with two hyphens (--), and an argument you gave starts with another kind of dash. It isn't shown in case it is part of a label.\n",
    );
  }
});

test("another command given --template says whose option it is, and a file's name may start with a long dash", async () => {
  for (const command of [[], ["send"], ["receive"], ["submit"], ["browser"]]) {
    const result = await run([...command, "--template", templateLink()]);
    assert.equal(result.code, EXIT.usage);
    assert.equal(result.stderr, "fidant: --template is an option of fidant request.\n");
  }
  for (const command of [["send", "--print-links"], ["browser"]]) {
    const result = await run([...command, "\u2014missing.txt"]);
    assert.notEqual(result.code, 0);
    assert.match(result.stderr, /\u2014missing\.txt/);
  }
});

test("a template link given to another command is told where it belongs, and isn't shown", async () => {
  const link = templateLink();
  const misplaced = [[], ["send"], ["receive"], ["submit"], ["browser"], ["request"]].flatMap(
    (command) =>
      [link, link.replace("https://", ""), `--from=${link}`].map((arg) => [...command, arg]),
  );
  for (const args of misplaced) {
    const result = await run(args);
    assert.equal(result.code, EXIT.usage, args.join(" "));
    assert.equal(
      result.stderr,
      "fidant: that is a template link, or a part of one, so it isn't shown. It says what a request asks for: give it to fidant request, after --template, in one pair of straight quotes (\"). If it is a file, rename it first.\n",
    );
  }
});

test("fidant request takes 10 --file labels, trimmed, two alike included", async () => {
  // The spaces around it don't count towards the 60 characters.
  const longest = ` ${"å".repeat(60)} `;
  const result = await run([
    "request",
    ...Array<string[]>(10).fill(["--file", longest]).flat(),
    ...UNREACHABLE,
  ]);
  assert.equal(result.code, EXIT.error);
  assert.match(result.stderr, /Can't reach/, "good labels go on to the floor check");
  assert.equal(result.stdout, "");
});

test("fidant request refuses a --from it can't send, before the server is checked", async () => {
  const unsafe =
    "fidant: Your name contains characters that can't be sent, or three or more spaces in a row. Remove them and try again.\n";
  const long = "fidant: Your name is too long. Shorten it to 100 characters or fewer.\n";
  const labels = Array<string>(10).fill(`--file=${"名".repeat(60)}`);
  for (const [args, message] of [
    [["--from=A\u202ena"], unsafe],
    [["--from=Anna   Berg", "--secret"], unsafe],
    [["--from=A\tB", "--file=ID"], unsafe],
    [[`--from=${"x".repeat(101)}`], long],
    [[`--from=${"x".repeat(101)}`, "--group", ...labels], long],
    [
      [`--from=${"名".repeat(100)}`, ...labels],
      "fidant: Your name and the labels are too long together. Shorten your name or a label.\n",
    ],
  ] as const) {
    const result = await run(["request", ...args, ...UNREACHABLE]);
    assert.equal(result.code, EXIT.usage, message);
    assert.equal(result.stderr, message);
    assert.equal(result.stdout, "");
  }
});

test("fidant request takes a --from, trimmed, with --file, --secret and --group, and a blank one", async () => {
  // The spaces around it don't count towards the 100 characters.
  const longest = `--from= ${"名".repeat(100)} `;
  for (const args of [
    [longest],
    [longest, "--secret", "."],
    [longest, "--group"],
    [longest, "--file=ID"],
    // Every label at its longest leaves no room for that name, but a blank one takes none.
    ["--from=   ", ...Array<string>(10).fill(`--file=${"名".repeat(60)}`)],
  ]) {
    const result = await run(["request", ...args, ...UNREACHABLE]);
    assert.equal(result.code, EXIT.error, args.join(" "));
    assert.match(result.stderr, /Can't reach/, "a good name goes on to the floor check");
    assert.equal(result.stdout, "");
  }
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
    for (const flags of [
      [],
      ["-y"],
      ["--no-interactive"],
      ["--group"],
      ["--group", "-y"],
      ["--max-size", "500mb"],
      ["--group", "--max-size", "33.5MB", "--stop-after", "1"],
      ["--group", "--stop-after", "100"],
    ]) {
      const ok = await run(["request", ...flags, dir, ...UNREACHABLE]);
      assert.equal(ok.code, EXIT.error);
      assert.match(ok.stderr, /Can't reach/, "a good folder goes on to the floor check");
      assert.equal(ok.stdout, "", "no request link before the floor check");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("--help lists fidant request, and its own --help its options", async () => {
  const overview = await run(["--help"]);
  assert.match(overview.stdout, /\n {2}request \[<folder>\] +/);
  const { stdout } = await run(["request", "--help"]);
  assert.match(stdout, /^Usage: fidant request \[options\] \[<folder>\]\n/);
  for (const option of [
    "--file",
    "--text",
    "--choice",
    "--multi-choice",
    "--template",
    "--from",
    "--check",
    "--group",
    "--stop-after",
    "--max-size",
    "--secret",
    "--origin",
    "--signaling",
    "--wait",
    "--help",
  ]) {
    assert.match(stdout, new RegExp(`\n {2}(-h, )?${option} `), option);
  }
  assert.match(stdout, /--file <label> [\s\S]*not a path/);
  assert.match(stdout, /\n {2}-y, --no-interactive Save or show without asking/);
  for (const option of ["--to", "--relay", "--print-links"]) {
    assert.doesNotMatch(stdout, new RegExp(`${option}\\b`), option);
  }
});

test("fidant request --secret never shows what may be a secret in a usage error", async () => {
  const dir = await mkdtemp(join(tmpdir(), "fidant-main-request-"));
  try {
    const file = join(dir, "hunter2");
    await writeFile(file, "x");
    const folder =
      "a folder given with --secret can't be used; it isn't named in case it is the secret.\n";
    for (const [args, stderr] of [
      [["--secret=hunter2"], "--secret takes no value: it asks the sender for the secret.\n"],
      [
        ["--secret", "--hunter2"],
        "an option or its value wasn't understood, and with --secret it isn't shown in case it is the secret. fidant request --help lists the options.\n",
      ],
      [["--secret", "hunter2"], folder],
      [["hunter2", "--secret"], folder],
      [["--secret", file], folder],
      [
        ["--secret", "--file", "hunter2"],
        "--secret can't be used with --file: to ask for a secret beside other things, or under a label of its own, use --text.\n",
      ],
      [["--secret", "hunter2", "hunter2"], undefined],
      [["--secret", "--wait", "hunter2"], undefined],
      [["--secret", "--origin", "hunter2"], undefined],
      [["--secret", "--signaling", "hunter2"], undefined],
      [["--secret", "--to", "hunter2"], undefined],
    ] as const) {
      const label = args.join(" ");
      const result = await run(["request", ...UNREACHABLE, ...args]);
      assert.equal(result.code, EXIT.usage, label);
      assert.doesNotMatch(result.stderr, /hunter2|pipe the secret/, label);
      assert.equal(result.stdout, "", label);
      if (stderr) {
        assert.equal(result.stderr, `fidant: ${stderr}`, label);
      }
    }
    const ok = await run(["request", "--secret", "--group", dir, ...UNREACHABLE]);
    assert.equal(ok.code, EXIT.error);
    assert.match(ok.stderr, /Can't reach/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** The output of fidant request in `cwd` on a terminal, under script(1) as in apps/e2e/src/terminal.ts, or on pipes. */
const requestIn = (cwd: string, terminal: boolean, args: readonly string[], env = {}) =>
  new Promise<string>((resolve) => {
    const argv = [process.execPath, main, "request", ...UNREACHABLE, ...args];
    const command = argv.map((word) => `'${word}'`).join(" ");
    const script =
      process.platform === "darwin"
        ? `script -q /dev/null ${command}`
        : `script -qe -c "${command}" /dev/null`;
    execFile(
      "sh",
      ["-c", `${terminal ? script : command} 2>&1 < /dev/null`],
      { cwd, timeout: 30_000, env: { ...process.env, ...env } },
      (_error, stdout) => resolve(stdout),
    );
  });

test("a template's number stops its link unless --stop-after does, and its lines go to stderr", async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "fidant-main-request-")));
  const env = stubRun(
    "stopAfter",
    'for (const at of ["log", "error"]) console[at] = (line) => process.stdout.write(at + ": " + line + "\\n");',
  );
  try {
    for (const [max, flags, stopAfter, said] of [
      [1, [], 1, true],
      [8, ["--stop-after=5"], 5, false],
      [8, ["--stop-after=20"], 20, false],
      [undefined, [], undefined, false],
    ] as const) {
      const link = templateLink({ group: true, ...(max && { max }) });
      const args = [...SIGNALING, "--group", `--template=${link}`, ...flags, "."];
      const output = (await requestIn(cwd, true, args, env)).replaceAll("\r", "");
      const run = JSON.parse(/log: (\{.*\})/.exec(output)?.[1] ?? "") as { stopAfter?: number };
      assert.equal(run.stopAfter, stopAfter, output);
      assert.match(output, /error: The template asks for: Hunter2 \(text\)\n/);
      assert.equal(/The template stops after/.test(output), said, output);
      assert.match(output, /error: The template has 2 fields, listed above\.\nlog: /);
      assert.doesNotMatch(output, /log: The template/);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("fidant request hands its fields in the flags' order to the run, and shows texts only on a terminal without a folder", async () => {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "fidant-main-request-")));
  const flags = ["--text=Allergies", "--file=ID", "--choice=Size\nS\nM", "--text=Note"];
  const fields = [
    { kind: "text", label: "Allergies" },
    { kind: "file", label: "ID" },
    { kind: "choice", label: "Size", multi: false, options: ["S", "M"] },
    { kind: "text", label: "Note" },
  ];
  try {
    for (const [terminal, folder, given] of [
      [true, [], { fields, showTexts: true, folder: cwd }],
      [true, ["."], { fields, folder: cwd }],
      [false, [], { fields, folder: cwd }],
    ] as const) {
      const env = stubRun("fields, showTexts, folder");
      const output = await requestIn(cwd, terminal, [...SIGNALING, ...flags, ...folder], env);
      assert.deepEqual(JSON.parse(/\{.*\}/.exec(output)?.[0] ?? "{}"), given, output);
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

// Only a run that saves checks the folder, so a current folder that takes no file tells which of
// the two a run does. root can write anywhere, so the mode alone proves nothing there.
test("fidant request --secret or --text saves unless stdout is a terminal and no folder is named", {
  skip: process.getuid?.() === 0,
}, async () => {
  const locked = await mkdtemp(join(tmpdir(), "fidant-main-request-"));
  await chmod(locked, 0o500);
  const output = (terminal: boolean, ...args: string[]) => requestIn(locked, terminal, args);
  try {
    assert.match(await output(true, "--secret"), /Can't reach/);
    assert.match(await output(true, "--secret", "."), /a folder given with --secret can't be used/);
    assert.match(await output(true), /can't save in \.: permission denied/);
    assert.match(await output(false, "--secret"), /can't save in \.: permission denied/);
    assert.match(await output(true, "--text=A"), /Can't reach/);
    assert.match(await output(false, "--text=A"), /can't save in \.: permission denied/);
    const template = await output(true, `--template=${templateLink()}`);
    assert.match(
      template.replaceAll("\r", ""),
      /The template asks for: Hunter2 \(text\)\nThe template asks for: Size \(one or more of these\)\n {2}Option: Hunter3\n {2}Option: M\nThe template has 2 fields, listed above\.\n[\s\S]*Can't reach/,
    );
    // Its files need the folder, wherever the text goes.
    assert.match(await output(true, "--text=A", "--file=B"), /can't save in \.: permission denied/);
  } finally {
    await rm(locked, { recursive: true, force: true });
  }
});
