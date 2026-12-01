import assert from "node:assert/strict";
import type { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { copyToClipboard } from "./menu.ts";

type Outcome = "missing" | "fails" | "copies";

/** A spawn whose tools behave as `outcomes` says, recording each run and what it was given. */
function fakeSpawn(outcomes: Record<string, Outcome>) {
  const runs: string[] = [];
  const written: string[] = [];
  const run = ((command: string) => {
    runs.push(command);
    const child = new EventEmitter() as EventEmitter & {
      stdin: EventEmitter & { end(text: string): void };
    };
    const stdin = new EventEmitter() as EventEmitter & { end(text: string): void };
    const outcome = outcomes[command] ?? "missing";
    stdin.end = (text: string) => {
      if (outcome === "missing") {
        // As Node does for a tool that never started: EPIPE on its stdin.
        setImmediate(() =>
          stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" })),
        );
      } else {
        written.push(text);
      }
    };
    child.stdin = stdin;
    setImmediate(() => {
      if (outcome === "missing") {
        // A missing tool can emit both `error` and `close`.
        child.emit(
          "error",
          Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" }),
        );
        child.emit("close", -2);
      } else {
        child.emit("close", outcome === "copies" ? 0 : 1);
      }
    });
    return child;
  }) as unknown as typeof spawn;
  return { run, runs, written };
}

test("a missing tool that emits error and close runs the next tool once", async () => {
  const fake = fakeSpawn({ "wl-copy": "missing", xclip: "copies" });
  assert.equal(await copyToClipboard("link", "linux", fake.run), true);
  // Let any late event of the missing tool fire.
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(fake.runs, ["wl-copy", "xclip"]);
  assert.deepEqual(fake.written, ["link"]);
});

test("every tool missing or failing gives false, each tried once", async () => {
  const fake = fakeSpawn({ "wl-copy": "missing", xclip: "fails", xsel: "missing" });
  assert.equal(await copyToClipboard("link", "linux", fake.run), false);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(fake.runs, ["wl-copy", "xclip", "xsel"]);
});

test("macOS uses pbcopy", async () => {
  const fake = fakeSpawn({ pbcopy: "copies" });
  assert.equal(await copyToClipboard("link", "darwin", fake.run), true);
  assert.deepEqual(fake.runs, ["pbcopy"]);
});
