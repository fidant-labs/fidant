import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileRefusal, REFUSALS } from "./file-problem.ts";

test("takes a file the send page would take", () => {
  assert.equal(fileRefusal({ name: "report.pdf", type: "application/pdf", size: 1000 }), "");
  assert.equal(fileRefusal({ name: "report.pdf", type: "", size: 0 }), "");
});

test("refuses an unsafe name or type, and a name too long to send, in the page's words", () => {
  assert.equal(fileRefusal({ name: "a‮b.txt", type: "", size: 1 }), REFUSALS.unsafe);
  assert.equal(fileRefusal({ name: "a   b.txt", type: "", size: 1 }), REFUSALS.unsafe);
  assert.equal(fileRefusal({ name: "a.txt", type: "text/‮plain", size: 1 }), REFUSALS.unsafe);
  assert.equal(
    fileRefusal({ name: `${"a".repeat(5000)}.txt`, type: "", size: 1 }),
    REFUSALS.tooLong,
  );
});

test("refuses a file too big to send in the page's words, not as a name too long", () => {
  assert.equal(fileRefusal({ name: "big.bin", type: "", size: 2 ** 52 }), "");
  assert.equal(fileRefusal({ name: "big.bin", type: "", size: 2 ** 52 + 1 }), REFUSALS.tooBig);
});

test("says each refusal exactly as the send page's English text does", () => {
  // Read as text: @fidant/cli doesn't depend on @fidant/web, as parity.test.ts reads the page.
  const en = readFileSync(
    new URL("../../web/src/i18n/site-transfer-en.ts", import.meta.url),
    "utf8",
  );
  // From the send page's fileError on, with each run of white space one space, as the
  // formatter may wrap a long text onto the line after its key.
  const fileError = en.slice(en.indexOf("fileError: {")).replace(/\s+/g, " ");
  for (const [key, text] of Object.entries(REFUSALS)) {
    assert.ok(fileError.includes(` ${key}: ${JSON.stringify(text)},`), key);
  }
});
