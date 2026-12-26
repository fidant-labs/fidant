import assert from "node:assert/strict";
import { test } from "node:test";
import { type ContainerNode, h, options, render } from "preact";
import { usePrepared } from "./use-prepared.ts";

test("the page asks for the hash worker's script as it opens, with nothing added", async () => {
  const opened: string[] = [];
  globalThis.Worker = class {
    constructor(url: URL) {
      opened.push(url.pathname);
      throw new Error("no worker in this test");
    }
  } as unknown as typeof Worker;
  options.requestAnimationFrame = (run) => setImmediate(run);
  const Page = () => {
    usePrepared();
    return null;
  };
  render(h(Page, null), { childNodes: [], firstChild: null } as unknown as ContainerNode);
  await new Promise(setImmediate);
  assert.equal(opened.length, 1);
  assert.match(opened[0] ?? "", /\/hash-worker\.ts$/);
});
