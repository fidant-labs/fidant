import assert from "node:assert/strict";
import { test } from "node:test";
import { type ContainerNode, h, options, render } from "preact";
import { useStill } from "./use-still.ts";

test("a download stands still after 5 s at the same byte, between its first and its last", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  options.requestAnimationFrame = (run) => setImmediate(run);
  let seen: ReturnType<typeof useStill> | undefined;
  const Page = ({ bytes }: { bytes: number }) => {
    seen = useStill(bytes, 100);
    return null;
  };
  const container = { childNodes: [], firstChild: null } as unknown as ContainerNode;
  const settled = async () => {
    await new Promise(setImmediate);
    await new Promise(setImmediate);
  };
  const at = async (bytes: number) => {
    render(h(Page, { bytes }), container);
    await settled();
    return seen;
  };
  const after = async (ms: number) => {
    t.mock.timers.tick(ms);
    await settled();
    return seen;
  };
  const moves = { still: false, again: false };

  await at(0);
  assert.deepEqual(await after(60_000), moves, "nothing has arrived yet");

  assert.deepEqual(await at(10), moves);
  assert.deepEqual(await after(4999), moves);
  assert.deepEqual(await after(1), { still: true, again: false });

  assert.deepEqual(await at(20), { still: false, again: true });
  await after(4999);
  assert.deepEqual(await at(30), { still: false, again: true }, "each piece starts the wait anew");
  assert.deepEqual(await after(4999), { still: false, again: true });
  assert.deepEqual(await after(1), { still: true, again: true });

  await at(100);
  assert.equal((await after(60_000))?.still, false, "every byte has arrived");
});
