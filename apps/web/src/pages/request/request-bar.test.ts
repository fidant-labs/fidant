import assert from "node:assert/strict";
import { test } from "node:test";
import { transfer as en, type TransferText } from "../../i18n/site-transfer-en.ts";
import { transfer as sv } from "../../i18n/site-transfer-sv.ts";
import { createTraceLog, record } from "../../lib/trace-log.ts";
import type { View } from "../receive/view.ts";
import { type BarLink, linkTraces, requestBar, tabStatus, waits } from "./request-bar.ts";

const offer = { from: "", name: "x", type: "", size: 100, text: false };
const waiting: View = { s: "connecting", waiting: true };
const receiving: View = { s: "receiving", offer, bytes: 50 };
const arrived = (saved?: true): View => ({
  s: "done",
  offer,
  blob: undefined,
  sha256: "",
  items: [
    {
      label: "",
      kind: "file",
      name: "x",
      type: "",
      size: 1,
      blob: new Blob(),
      ...(saved && { saved }),
    },
  ],
});
const text: View = {
  s: "done",
  offer,
  blob: undefined,
  sha256: "",
  items: [{ label: "", kind: "text", name: "x", type: "", size: 1, blob: new Blob() }],
};
const failed: View = { s: "failed", problem: "lost" };

const link = (key: number, views: View[], more: Partial<BarLink> = {}): BarLink => ({
  key,
  name: `Person ${key}`,
  group: false,
  done: false,
  compare: false,
  unsaved: false,
  pages: views.map((view) => ({ view, traces: createTraceLog("recipient"), held: false })),
  ...more,
});
const held = (key: number, view: View, more?: Partial<BarLink>) =>
  link(key, [], { pages: [{ view, traces: createTraceLog("recipient"), held: true }], ...more });
const done = (key: number, saved?: true) => link(key, [arrived(saved)], { done: true });
const plain = (text: string | undefined) => text?.replaceAll("\u00a0", " ");
const says = (links: BarLink[], t: TransferText = en) => {
  const bar = requestBar(t, links);
  return bar && [plain(bar.main), bar.link?.name, plain(bar.sub)];
};

test("one link's bar says what its receive page does, a file not saved yet included", () => {
  assert.deepEqual(says([link(1, [waiting])]), [
    "Waiting for the sender",
    undefined,
    "Keep the tab open",
  ]);
  assert.deepEqual(says([link(1, [{ s: "offer", offer }], { compare: true })]), [
    "Ready when you are",
    undefined,
    undefined,
  ]);
  assert.deepEqual(says([done(1)]), [
    "Received but not saved yet",
    undefined,
    "Press Download to save the file",
  ]);
  // Receive and Download are off while the reply is held.
  for (const view of [{ s: "offer", offer } as const, arrived(), text]) {
    assert.deepEqual(says([held(1, view)]), ["The reply is held", undefined, undefined]);
    assert.equal(requestBar(en, [held(1, view)])?.done, false);
    assert.equal(requestBar(en, [held(1, view)])?.progress, 0);
    const two = [done(2, true), held(1, view, { done: view.s === "done" })];
    assert.equal(requestBar(en, two)?.progress, 0.5);
  }
  assert.equal(requestBar(en, [done(1)])?.done, false);
  assert.equal(requestBar(en, [done(1, true)])?.done, true);
  // A group's page that receives goes before the one parked for the next sender.
  assert.equal(says([link(1, [waiting, receiving], { group: true })])?.[0], "Downloading…");
  assert.equal(requestBar(en, [link(1, [], { group: true, done: true })]), undefined);
});

test("several links' bar counts the links that are done", () => {
  assert.equal(requestBar(en, [link(1, [waiting]), link(2, [waiting])])?.waiting, true);
  assert.deepEqual(says([link(1, [waiting]), link(2, [])]), [
    "0 of 2 links done",
    undefined,
    "Keep the tab open",
  ]);
  assert.deepEqual(says([link(1, [waiting]), done(2, true)], sv), [
    "1 av 2 länkar klara",
    undefined,
    "Håll fliken öppen",
  ]);
  assert.deepEqual(says([done(1, true), done(2, true)]), [
    "All links done",
    undefined,
    "Checked, exactly as sent",
  ]);
  // A group may have stopped with nothing received, so nothing says it was checked.
  const stopped = link(2, [], { group: true, done: true });
  assert.deepEqual(says([done(1, true), stopped], sv), ["Alla länkar klara", undefined, undefined]);
});

test("the first link in the list with the same need is named, with what it needs", () => {
  const cases: [BarLink, string, string][] = [
    [link(2, [waiting], { compare: true }), "Compare the safety number", "Jämför kontrollnumret"],
    [link(2, [{ s: "offer", offer }]), "Ready when you are", "Redo när du är"],
    [link(2, [{ s: "save", offer }]), "Choose where to save", "Välj var du vill spara"],
    [link(2, [failed]), "Not received", "Inte mottaget"],
    [link(2, [{ s: "refused", problem: "senderLeft" }]), "Not received", "Inte mottaget"],
  ];
  for (const [needs, english, swedish] of cases) {
    const links: BarLink[] = [link(1, [waiting]), needs, link(3, [failed])];
    assert.deepEqual(says(links), [english, "Person 2", "0 of 3 links done"]);
    assert.deepEqual(says(links, sv), [swedish, "Person 2", "0 av 3 länkar klara"]);
    assert.equal(requestBar(en, links)?.waiting, false);
  }
  // The person declined it, so nothing asks for them, and only a link that waits needs the tab.
  const declined = link(2, [{ s: "declined" }]);
  assert.deepEqual(says([link(1, [waiting]), declined])?.slice(1), [
    undefined,
    "Keep the tab open",
  ]);
  assert.deepEqual(says([done(1, true), declined])?.slice(1), [undefined, undefined]);
  assert.equal(waits(link(1, [])), true);
  assert.equal(waits(declined), false);
  assert.equal(waits(done(1)), false);
});

test("a safety number goes first, then an offer, a file to save and a failure, in any order", () => {
  const links = [
    link(0, [waiting]),
    link(1, [failed]),
    done(2),
    link(3, [{ s: "offer", offer }]),
    link(4, [waiting], { compare: true }),
  ];
  for (const name of ["Person 4", "Person 3", "Person 2", "Person 1"]) {
    assert.equal(says(links)?.[1], name);
    links.pop();
  }
});

test("a reply the page holds back is named as held, and waits behind what the person can take", () => {
  const offered: View = { s: "offer", offer };
  const links = [link(1, [waiting]), held(2, offered), link(3, [failed])];
  assert.deepEqual(says(links), ["The reply is held", "Person 2", "0 of 3 links done"]);
  assert.deepEqual(says(links, sv), ["Svaret hålls kvar", "Person 2", "0 av 3 länkar klara"]);
  assert.equal(says([...links, link(4, [offered])])?.[1], "Person 4");
  // A file that can still be saved goes first, and nothing is held before a reply comes.
  assert.deepEqual(says([held(1, arrived(), { done: true }), done(2)])?.slice(0, 2), [
    "Save file",
    "Person 2",
  ]);
  assert.equal(says([link(1, [waiting]), held(2, waiting)])?.[0], "0 of 2 links done");
  // A file saved before it was held again is done; a text that is hidden isn't.
  assert.equal(requestBar(en, [done(1, true), held(2, arrived(true), { done: true })])?.done, true);
  assert.deepEqual(says([done(1, true), held(2, text, { done: true })]), [
    "The reply is held",
    "Person 2",
    "1 of 2 links done",
  ]);
  assert.equal(says([link(1, [waiting]), held(2, { s: "save", offer })])?.[0], "The reply is held");
  const large: View = { s: "done", offer, blob: new Blob(), sha256: "" };
  assert.equal(requestBar(en, [done(1, true), held(2, large, { done: true })])?.done, false);
});

test("the bar is green once every link is done and no file is left to save", () => {
  const green = (...links: BarLink[]) => requestBar(en, links)?.done;
  assert.equal(green(done(1, true), link(2, [waiting])), false);
  assert.equal(green(done(1, true), done(2)), false);
  assert.deepEqual(says([done(1, true), done(2)]), ["Save file", "Person 2", "1 of 2 links done"]);
  assert.equal(
    green(done(1, true), link(2, [], { group: true, done: true, unsaved: true })),
    false,
  );
  assert.equal(green(done(1, true), done(2, true)), true);
});

test("the bar's progress is the mean of its links'", () => {
  const progress = (...links: BarLink[]) => requestBar(en, links)?.progress;
  assert.equal(progress(link(1, [waiting]), link(2, [receiving])), 0.25);
  assert.equal(progress(done(1, true), link(2, [receiving])), 0.75);
  assert.equal(progress(link(1, [receiving])), 0.5);
  assert.equal(progress(link(1, [waiting]), link(2, [], { group: true, done: true })), 0.5);
  assert.equal(progress(link(1, [waiting]), link(2, [receiving, waiting], { group: true })), 0.25);
});

test("the traces are each link's under its name, a group's in one list by time", () => {
  const at = (now: number) => record(createTraceLog("recipient"), { t: "socket-open" }, now);
  const group = link(2, [], {
    group: true,
    pages: [
      { view: waiting, traces: at(3), held: false },
      { view: receiving, traces: at(1), held: false },
    ],
  });
  const stopped = link(3, [], { group: true, done: true });
  const listed = linkTraces([link(1, [waiting]), group, stopped]);
  assert.deepEqual(
    listed.map(({ key, name, log }) => [key, name, log.entries.map((entry) => entry.at)]),
    [
      [1, "Person 1", []],
      [2, "Person 2", [1, 3]],
    ],
  );
  // With no page left, one empty log, which the panel says is empty.
  assert.deepEqual(
    linkTraces([stopped, stopped]).map(({ name, log }) => [name, log.entries]),
    [[undefined, []]],
  );
  assert.deepEqual(
    linkTraces([link(1, [waiting])]).map(({ name }) => name),
    [undefined],
  );
});

test("the tab hears that a reply is held once it has arrived, texts too", () => {
  for (const view of [arrived(), text]) {
    assert.equal(tabStatus("done", true, held(1, view).pages), "held");
    assert.equal(tabStatus("done", false, held(1, view).pages), "held");
  }
  assert.equal(tabStatus("done", true, link(1, [arrived()]).pages), "unsaved");
  assert.equal(tabStatus("done", false, link(1, [text]).pages), "done");
  // A file that is downloaded already can't be held.
  assert.equal(tabStatus("done", false, held(1, arrived(true)).pages), "done");
  // While the link is open, the tab shows an open transfer.
  assert.equal(tabStatus("active", false, held(1, { s: "offer", offer }).pages), "active");
  // A group that stopped has no page left.
  assert.equal(tabStatus("done", true, []), "unsaved");
});
