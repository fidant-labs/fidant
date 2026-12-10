import assert from "node:assert/strict";
import { constants } from "node:os";
import { test } from "node:test";
import { errorReason, printable, showable } from "./printable.ts";

test("replaces control and format characters and keeps the rest", () => {
  assert.equal(printable("a\x1b[2Jb\x07c\nd​e‮f\x9b"), "a?[2Jb?c?d?e?f?");
  assert.equal(printable("a\u2028b\u2029c"), "a?b?c");
  assert.equal(printable("Åsa 名前 🙂.txt"), "Åsa 名前 🙂.txt");
});

test("an error's reason is its code, or else its message, printable", () => {
  assert.equal(errorReason(Object.assign(new Error("denied"), { code: "EACCES" })), "EACCES");
  assert.equal(errorReason(new Error("bad\x1b[2J")), "bad?[2J");
  assert.equal(errorReason("odd"), "odd");
});

test("a system error's reason is its message in words beside its code", () => {
  const errno = -constants.errno.EACCES;
  const denied = Object.assign(new Error("open failed"), { code: "EACCES", errno });
  assert.equal(errorReason(denied), "permission denied (EACCES)");
  // An errno that names another code, or none, leaves the bare code.
  const mismatched = Object.assign(new Error("x"), { code: "EADDRINUSE", errno });
  assert.equal(errorReason(mismatched), "EADDRINUSE");
  assert.equal(errorReason(Object.assign(new Error("x"), { code: "EACCES", errno: 7 })), "EACCES");
  assert.equal(
    errorReason(Object.assign(new Error("x"), { code: "EACCES", errno: "-13" })),
    "EACCES",
  );
  // A code from elsewhere is printable too.
  assert.equal(errorReason(Object.assign(new Error("x"), { code: "E\x1b[2J" })), "E?[2J");
});

test("a secret shows as text, and says when a character was replaced", () => {
  const show = (secret: string | Uint8Array) =>
    showable(typeof secret === "string" ? new TextEncoder().encode(secret) : secret);
  assert.deepEqual(show("a\tb\r\nc\n"), { text: "a\tb\nc\n", exact: true });
  assert.deepEqual(show(""), { text: "", exact: true });
  // A character the secret holds itself is no replacement.
  assert.deepEqual(show("why? \ufffd"), { text: "why? \ufffd", exact: true });
  for (const [secret, text] of [
    ["\x1b[2Jhunter2\x07", "?[2Jhunter2?"],
    ["a\rb", "a?b"],
    ["\ufeffa", "?a"],
    ["a\u202eb\u2028", "a?b?"],
    [new Uint8Array([0x61, 0xff, 0x62]), "a\ufffdb"],
  ] as const) {
    assert.deepEqual(show(secret), { text, exact: false }, JSON.stringify(text));
  }
});
