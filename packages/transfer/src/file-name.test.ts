import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_NAME_BYTES, safeName } from "./file-name.ts";

test("safeName keeps a plain name", () => {
  assert.equal(safeName("report 2026.pdf"), "report 2026.pdf");
  assert.equal(safeName("åäö.txt"), "åäö.txt");
});

test("safeName makes paths and odd names plain", () => {
  const cases: [string, string][] = [
    ["../../x", "_._.._x"],
    ["a/b", "a_b"],
    ["a\\b", "a_b"],
    ['a<b>c:d"e|f?g*h', "a_b_c_d_e_f_g_h"],
    ["a\u0000b", "a_b"],
    [".bashrc", "_bashrc"],
    ["CON.txt", "_CON.txt"],
    ["com1", "_com1"],
    ["nul.tar.gz", "_nul.tar.gz"],
    ["con .txt", "_con .txt"],
    ["LPT1 . x", "_LPT1 . x"],
    ["CONIN$", "_CONIN$"],
    ["conout$.txt", "_conout$.txt"],
    ["COM¹", "_COM¹"],
    ["LPT².txt", "_LPT².txt"],
    ["com³ .txt", "_com³ .txt"],
    ["console.txt", "console.txt"],
    ["con x.txt", "con x.txt"],
    ["COM⁴", "COM⁴"],
    ["name.", "name"],
    ["name . .", "name"],
    [".", "file"],
    ["..", "file"],
    ["___", "file"],
    ["///", "file"],
    ["", "file"],
  ];
  for (const [name, expected] of cases) {
    assert.equal(safeName(name), expected, JSON.stringify(name));
  }
});

test("safeName trims a long name to 255 bytes, keeping its extension and whole characters", () => {
  const stem = "€".repeat(100); // 300 bytes, 3 per character
  const safe = safeName(`${stem}.txt`);
  assert.ok(new TextEncoder().encode(safe).length <= MAX_NAME_BYTES);
  assert.ok(safe.endsWith(".txt"));
  const kept = safe.slice(0, -".txt".length);
  assert.ok(stem.startsWith(kept));
  assert.equal(kept.length, Math.floor((MAX_NAME_BYTES - 4) / 3));
});

test("safeName catches a device name that only trimming to 255 bytes leaves", () => {
  for (const ext of [".txt", ""]) {
    const safe = safeName(`CON${" ".repeat(300)}x${ext}`);
    assert.ok(safe.startsWith("_CON"), JSON.stringify(safe));
    assert.ok(new TextEncoder().encode(safe).length <= MAX_NAME_BYTES);
    assert.doesNotMatch(safe, /[. ]$/);
  }
});
