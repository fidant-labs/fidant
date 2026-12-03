import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IN_CI,
  type LinkOutputInput,
  linkOutput,
  NEEDS_FLAG,
  ON_TERMINAL,
  TO_WITH_PRINT,
  TO_WITHOUT_MENU,
  WITH_BROWSER,
} from "./link-output.ts";

/** A terminal on both ends, no flags, no CI. */
const terminal: LinkOutputInput = {
  printLinks: false,
  noInteractive: false,
  browser: false,
  to: false,
  stdinTTY: true,
  stdoutTTY: true,
  stdoutIsFile: false,
  env: {},
};
/** --print-links with stdout into a pipe. */
const piped: LinkOutputInput = { ...terminal, printLinks: true, stdoutTTY: false };

test("a terminal without -y or --print-links gets the menu", () => {
  assert.deepEqual(linkOutput(terminal), { output: "menu" });
  assert.deepEqual(linkOutput({ ...terminal, to: true }), { output: "menu" });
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

test("--to is refused without the menu, with --print-links until FID-612", () => {
  assert.deepEqual(linkOutput({ ...piped, to: true }), { problem: TO_WITH_PRINT });
  assert.deepEqual(linkOutput({ ...terminal, to: true, noInteractive: true }), {
    problem: TO_WITHOUT_MENU,
  });
});
