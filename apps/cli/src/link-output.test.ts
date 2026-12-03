import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IN_CI,
  type LinkOutputInput,
  linkOutput,
  NAME_BLANK,
  NAME_CONTROL,
  NAME_TOO_LONG,
  NAME_TWICE,
  NEEDS_FLAG,
  namesProblem,
  ON_TERMINAL,
  TOO_MANY_NAMES,
  WITH_BROWSER,
} from "./link-output.ts";

/** A terminal on both ends, no flags, no CI. */
const terminal: LinkOutputInput = {
  printLinks: false,
  noInteractive: false,
  browser: false,
  stdinTTY: true,
  stdoutTTY: true,
  stdoutIsFile: false,
  env: {},
};
/** --print-links with stdout into a pipe. */
const piped: LinkOutputInput = { ...terminal, printLinks: true, stdoutTTY: false };

test("a terminal without -y or --print-links gets the menu", () => {
  assert.deepEqual(linkOutput(terminal), { output: "menu" });
  assert.deepEqual(linkOutput({ ...terminal, env: { CI: "true" } }), { output: "menu" });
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

test("CI set to the empty string, false or 0 is not CI", () => {
  for (const CI of ["", "false", "0"]) {
    assert.deepEqual(linkOutput({ ...piped, env: { CI } }), { output: "print" }, CI);
  }
});

test("--print-links with --browser is refused; --browser alone hands over to the page", () => {
  assert.deepEqual(linkOutput({ ...piped, browser: true }), { problem: WITH_BROWSER });
  assert.deepEqual(linkOutput({ ...terminal, browser: true, printLinks: true }), {
    problem: WITH_BROWSER,
  });
  assert.deepEqual(linkOutput({ ...terminal, browser: true }), { output: "browser" });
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
