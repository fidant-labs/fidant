import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  IN_CI,
  IN_STEP_FILE,
  type LinkOutputInput,
  linkOutput,
  NAME_BLANK,
  NAME_CONTROL,
  NAME_TAKEN,
  NAME_TOO_LONG,
  NAME_TWICE,
  NEEDS_FLAG,
  namesProblem,
  ON_TERMINAL,
  SUBMIT_PRINTS,
  TOO_MANY_NAMES,
  TYPED_BLANK,
  TYPED_CONTROL,
  TYPED_TOO_LONG,
  typedNameProblem,
  WAIT_WITH_MENU,
  WITH_BROWSER,
} from "./link-output.ts";

/** A terminal on both ends, no flags, no CI. */
const terminal: LinkOutputInput = {
  printLinks: false,
  noInteractive: false,
  browser: false,
  submit: false,
  stdinTTY: true,
  stdoutTTY: true,
  stdoutIsFile: false,
  stdoutIsStepFile: false,
  env: {},
};
/** --print-links with stdout into a pipe. */
const piped: LinkOutputInput = { ...terminal, printLinks: true, stdoutTTY: false };

test("a terminal without -y or --print-links gets the menu", () => {
  assert.deepEqual(linkOutput(terminal), { output: "menu" });
  assert.deepEqual(linkOutput({ ...terminal, env: { CI: "true" } }), { output: "menu" });
});

test("--wait with the menu is refused, and without it is left to the run", () => {
  assert.deepEqual(linkOutput({ ...terminal, wait: true }), { problem: WAIT_WITH_MENU });
  assert.deepEqual(linkOutput({ ...piped, wait: true }), { output: "print" });
});

test("without the menu and without --print-links, nothing is printed", () => {
  for (const input of [
    { ...terminal, noInteractive: true },
    { ...terminal, stdoutTTY: false },
    { ...terminal, stdinTTY: false },
    { ...terminal, stdinTTY: false, stdoutTTY: false, stdoutIsFile: true },
  ]) {
    assert.deepEqual(linkOutput(input), { problem: NEEDS_FLAG }, JSON.stringify(input));
  }
});

test("--print-links is refused when stdout is a terminal, with or without -y", () => {
  assert.deepEqual(linkOutput({ ...terminal, printLinks: true }), { problem: ON_TERMINAL });
  assert.deepEqual(linkOutput({ ...terminal, printLinks: true, noInteractive: true }), {
    problem: ON_TERMINAL,
  });
  assert.deepEqual(linkOutput({ ...terminal, printLinks: true, stdinTTY: false }), {
    problem: ON_TERMINAL,
  });
});

test("--print-links prints into a pipe or a file, with or without a terminal on stdin", () => {
  assert.deepEqual(linkOutput(piped), { output: "print" });
  assert.deepEqual(linkOutput({ ...piped, stdinTTY: false, noInteractive: true }), {
    output: "print",
  });
  assert.deepEqual(linkOutput({ ...piped, stdoutIsFile: true }), { output: "print" });
});

test("in CI, --print-links prints only into a file", () => {
  for (const CI of ["true", "1", "yes", "False"]) {
    assert.deepEqual(linkOutput({ ...piped, env: { CI } }), { problem: IN_CI }, CI);
    assert.deepEqual(
      linkOutput({ ...piped, stdoutIsFile: true, env: { CI } }),
      { output: "print" },
      CI,
    );
  }
});

test("in CI, --print-links won't print into one of GitHub's step files", () => {
  const stepFile = { ...piped, stdoutIsFile: true, stdoutIsStepFile: true };
  assert.deepEqual(linkOutput({ ...stepFile, env: { CI: "true" } }), { problem: IN_STEP_FILE });
  // Outside CI the file rule doesn't apply, as for any file.
  assert.deepEqual(linkOutput(stepFile), { output: "print" });
});

test("CI set to the empty string, false or 0 is not CI", () => {
  for (const CI of ["", "false", "0"]) {
    assert.deepEqual(linkOutput({ ...piped, env: { CI } }), { output: "print" }, CI);
  }
});

test("--print-links with fidant browser is refused; fidant browser alone hands over to the page", () => {
  assert.deepEqual(linkOutput({ ...piped, browser: true }), { problem: WITH_BROWSER });
  assert.deepEqual(linkOutput({ ...terminal, browser: true, printLinks: true }), {
    problem: WITH_BROWSER,
  });
  assert.deepEqual(linkOutput({ ...terminal, browser: true }), { output: "browser" });
});

test("fidant submit never opens the menu, prints no link and refuses --print-links", () => {
  for (const input of [
    terminal,
    { ...terminal, stdoutTTY: false },
    { ...terminal, env: { CI: "1" } },
  ]) {
    assert.deepEqual(linkOutput({ ...input, submit: true }), { output: "submit" });
  }
  assert.deepEqual(linkOutput({ ...piped, submit: true }), { problem: SUBMIT_PRINTS });
});

test("--print-links takes the names it can print as name<TAB>link lines", () => {
  assert.equal(namesProblem([]), undefined);
  assert.equal(namesProblem(["Anna"]), undefined);
  assert.equal(namesProblem([" Anna ", "Build box", "Åsa 🔑"]), undefined);
  assert.equal(namesProblem(["x".repeat(40)]), undefined);
  assert.equal(namesProblem(["🔑".repeat(40)]), undefined, "40 code points, 80 UTF-16 units");
  assert.equal(
    namesProblem(Array.from({ length: 256 }, (_, i) => `r${i}`)),
    undefined,
    "MAX_LINKS names",
  );
});

test("--print-links refuses names it can't print or tell apart", () => {
  for (const [names, problem] of [
    [["An\tna"], NAME_CONTROL],
    [["Anna\t"], NAME_CONTROL],
    [["Anna\n"], NAME_CONTROL],
    [["Anna\r"], NAME_CONTROL],
    [["An\x1b[2Jna"], NAME_CONTROL],
    [["An\u200bna"], NAME_CONTROL],
    [["An\u202ena"], NAME_CONTROL],
    [["An\u2028na"], NAME_CONTROL],
    [["An\u2029na"], NAME_CONTROL],
    [["Anna", ""], NAME_BLANK],
    [["   "], NAME_BLANK],
    [["x".repeat(41)], NAME_TOO_LONG],
    [[` ${"x".repeat(41)} `], NAME_TOO_LONG],
    [["Anna", "Anna"], NAME_TWICE],
    [["Anna", " Anna "], NAME_TWICE],
    [Array.from({ length: 257 }, (_, i) => `r${i}`), TOO_MANY_NAMES],
  ] as const) {
    assert.equal(namesProblem(names), problem, JSON.stringify(names).slice(0, 80));
  }
});

test("a typed name is added when no name this run has had is the same", () => {
  assert.equal(typedNameProblem("Bo", []), undefined);
  assert.equal(typedNameProblem("Bo", ["Anna", "Build box"]), undefined);
  assert.equal(typedNameProblem("🔑".repeat(40), ["Anna"]), undefined);
  assert.equal(typedNameProblem("bo", ["Bo"]), undefined, "case tells names apart, as for --to");
});

test("a typed name equal after trimming to a name this run has had is taken", () => {
  assert.equal(typedNameProblem("Anna", ["Anna"]), NAME_TAKEN);
  assert.equal(typedNameProblem(" Anna ", ["Anna"]), NAME_TAKEN);
  assert.equal(typedNameProblem("Anna", [" Anna "]), NAME_TAKEN, "a --to name as given");
  assert.equal(typedNameProblem("Bo", new Set(["Anna", "Bo"])), NAME_TAKEN);
});

test("a typed name gets the same checks as a --to name, in its own words", () => {
  for (const [name, problem] of [
    ["Bo\t", TYPED_CONTROL],
    ["B\x1b[2Jo", TYPED_CONTROL],
    ["B\u200bo", TYPED_CONTROL],
    ["B\u2028o", TYPED_CONTROL],
    ["", TYPED_BLANK],
    ["   ", TYPED_BLANK],
    ["x".repeat(41), TYPED_TOO_LONG],
  ] as const) {
    assert.equal(typedNameProblem(name, []), problem, JSON.stringify(name));
  }
  for (const message of [NAME_TAKEN, TYPED_CONTROL, TYPED_BLANK, TYPED_TOO_LONG]) {
    assert.doesNotMatch(message, /--to/);
  }
});

// The paths reach the shell's commands only as variables.
const env = {
  ...process.env,
  NODE: process.execPath,
  LINK_OUTPUT: new URL("./link-output.ts", import.meta.url).href,
};
const WRITES = `
  const { writeLink } = await import(process.env.LINK_OUTPUT);
  await new Promise((resolve) => process.stdin.on("end", resolve).resume());
  try {
    writeLink("https://fidant.test/r/a#key");
    console.error("written");
  } catch (error) {
    console.error(error.message);
  }
`;
const UNWRITTEN = "the link can't be written to stdout, so nobody can open it: ";

for (const [to, said] of [
  ["| cat", "written"],
  // sh starts the CLI's end once the reader is gone.
  ["| true", `${UNWRITTEN}broken pipe (EPIPE)`],
  [">/dev/null", `${UNWRITTEN}stdout is closed or goes to /dev/null`],
  [">&-", `${UNWRITTEN}stdout is closed or goes to /dev/null`],
] as const) {
  test(`a link written to ${to} ends as "${said}"`, async () => {
    const { stderr } = await promisify(execFile)(
      "sh",
      ["-c", `sleep 0.3 | "$NODE" --input-type=module --eval "$0" ${to}`, WRITES],
      { env },
    );
    assert.equal(stderr, `${said}\n`);
  });
}

for (const [stdout, reader] of [
  // A parent that runs the CLI from Node gives it a socket, sh a pipe.
  ["a pipe", ["sh", "-c", '"$NODE" --input-type=module --eval "$0" | (sleep 0.3; cat)']],
  ["a socket", [process.execPath, "--input-type=module", "--eval"]],
] as const) {
  test(`every link arrives whole and in order at a reader slower than ${stdout} is big`, async () => {
    const lines = Array.from({ length: 1000 }, (_, n) => `${n}${"x".repeat(3000)}`);
    const code = `
      process.stdout.on("error", () => {});
      const { writeLink } = await import(process.env.LINK_OUTPUT);
      for (let n = 0; n < 1000; n++) {
        writeLink(n + "x".repeat(3000));
        if (n % 2 === 0) {
          // The reader gets room while a line still waits in the stream.
          await new Promise((resolve) => setTimeout(resolve, 1));
        }
      }
    `;
    const [file, ...args] = reader;
    const child = spawn(file, [...args, code], { env, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok((await text(child.stdout)) === `${lines.join("\n")}\n`, "the lines, unchanged");
  });
}

test("a link written to a file is one line in it, after what was there", () => {
  const out = execFileSync(
    "sh",
    [
      "-c",
      `f=$(mktemp) && echo before >"$f" && "$NODE" --input-type=module --eval "$0" >>"$f" </dev/null 2>&1; cat "$f"; rm "$f"`,
      WRITES,
    ],
    { env },
  );
  assert.equal(out.toString(), "before\nhttps://fidant.test/r/a#key\nwritten\n");
});
