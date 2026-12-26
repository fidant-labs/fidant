import assert from "node:assert/strict";
import { test } from "node:test";
import { transfer as en } from "../i18n/site-transfer-en.ts";
import { transfer as sv } from "../i18n/site-transfer-sv.ts";
import { onPhone } from "./on-phone.ts";

test("a touch screen is asked to keep the page on screen, a computer only to keep the tab open", (t) => {
  const texts = () =>
    [en, sv].flatMap(({ send, receive, submit }) => [
      send.keepOpen(onPhone()),
      receive.receivingCaption(onPhone()),
      submit.statusLede(onPhone()),
    ]);
  // Node has no matchMedia, as when the pages are prerendered.
  const computer = texts();
  for (const text of computer) {
    assert.match(text, /Keep the tab open|Håll fliken öppen/);
  }
  t.after(() => Reflect.deleteProperty(globalThis, "matchMedia"));
  let coarse = false;
  Object.assign(globalThis, {
    matchMedia: (query: string) => ({ matches: query === "(pointer: coarse)" && coarse }),
  });
  assert.deepEqual(texts(), computer);
  coarse = true;
  for (const text of texts()) {
    assert.match(text, /Keep this page on screen|Ha kvar sidan på skärmen/);
  }
});
