import assert from "node:assert/strict";
import { test } from "node:test";
import { HEADER_BYTES, pageScripts } from "./script-budgets.ts";

const rc = {
  ci: {
    collect: { url: ["https://fidant.test:8444/", "https://fidant.test:8444/send"] },
    assert: {
      assertMatrix: [
        {
          matchingUrlPattern: ":8444/send",
          assertions: {
            "resource-summary:script:size": ["error", { maxNumericValue: 300 }] as const,
          },
        },
        {
          assertions: {
            "resource-summary:script:size": ["error", { maxNumericValue: 5000 }] as const,
          },
        },
      ],
    },
  },
};

const files = new Map<string, string | Uint8Array>([
  ["pages/index.html", `<script src="/assets/a-1.js"></script><link href="/assets/a-1.js" />`],
  [
    "pages/send/index.html",
    `<link href="/assets/b.x-2.js" /><script src="/assets/a-1.js" data-preload="/assets/c-3.js"></script><link href="/assets/s-4.css" />`,
  ],
  ["assets/a-1.js", "å".repeat(10)],
  ["assets/b.x-2.js", new Uint8Array(30)],
  ["assets/c-3.js", "c"],
]);

test("each page counts the scripts it names once, with their headers, against its smallest budget", () => {
  assert.deepEqual(pageScripts(rc, files), [
    { path: "/", bytes: 20 + HEADER_BYTES, budget: 5000 },
    { path: "/send", bytes: 20 + 30 + 1 + 3 * HEADER_BYTES, budget: 300 },
  ]);
});

test("a page lighthouserc.json names that the build lacks fails", () => {
  const without = new Map(files);
  without.delete("pages/send/index.html");
  assert.throws(() => pageScripts(rc, without), /names \/send, which the build lacks/);
});

test("a script a page names that the build lacks fails", () => {
  const without = new Map(files);
  without.delete("assets/c-3.js");
  assert.throws(() => pageScripts(rc, without), /\/send loads \/assets\/c-3.js/);
});
