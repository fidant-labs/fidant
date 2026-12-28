import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { test } from "node:test";
import { emailedFragment } from "@fidant/protocol";
import { createLink, createLinkId } from "@fidant/transfer/link";
import type { SecretPromptIo } from "./secret-input.ts";
import {
  EMAILED_LINK,
  LINK_PROMPT,
  MAX_LINK_BYTES,
  NOT_A_SEND_LINK,
  parseSendLink,
  promptSendLink,
  readSendLink,
} from "./send-link.ts";

const ORIGIN = "https://fidant.se";
const { linkId, secret, url } = createLink(ORIGIN);
const good = { linkId, secret };
const other = createLink("https://files.example:8443").url;
const otherProblem =
  "The send link is for https://files.example:8443, not https://fidant.se. That is another site, which would then serve the transfer: pass --origin https://files.example:8443 only if you trust it.";

test("a send link gives its ID and secret, with white space around it", () => {
  for (const text of [url, `${url}\n`, `${url}\r\n`, `\n  ${url}\t\n\n`]) {
    assert.deepEqual(parseSendLink(text, ORIGIN), good, JSON.stringify(text));
  }
});

test("anything but exactly one send link is refused in fixed words", () => {
  const path = `/r/${linkId}#${secret}`;
  const refused = [
    "",
    " \n",
    "not a link",
    secret,
    path,
    `fidant.se${path}`,
    `http://fidant.se${path}`,
    `ftp://fidant.se${path}`,
    `${ORIGIN}/r/${linkId}`,
    `${ORIGIN}/r/${secret}#${linkId}`,
    `${ORIGIN}/s/${linkId}#${secret}`,
    `${ORIGIN}/r/${linkId}/x#${secret}`,
    `${ORIGIN}/r/${linkId}?#${secret}`,
    `${ORIGIN}/r/${linkId}?${secret}#${secret}`,
    `${ORIGIN}/r/${linkId}#${secret}x`,
    `${ORIGIN}/r/${linkId}#${secret.slice(1)}`,
    `https://${secret}@fidant.se${path}`,
    `https://${secret}@files.example${path}`,
    `https://a:${secret}@files.example${path}`,
    `https://files.example/r/${linkId}?${secret}#${secret}`,
    // A key in place of the host, or within it. The URL parser would give it in lower case.
    `https://${secret}A${path}`,
    `https://A${secret}.example${path}`,
    // More than one link, and a link broken in two, which the URL parser would join again.
    `${url}\n${url}`,
    `${url} ${url}`,
    `${url}${url}`,
    `${url}\n${other}`,
    `${url.slice(0, -5)}\n${url.slice(-5)}`,
  ];
  for (const text of refused) {
    assert.deepEqual(parseSendLink(text, ORIGIN), { problem: NOT_A_SEND_LINK }, text);
  }
});

test("a link for another origin is refused with nothing of it but that origin", () => {
  assert.deepEqual(parseSendLink(other, ORIGIN), { problem: otherProblem });
});

test("an emailed link is sent to a browser", () => {
  const fragment = emailedFragment(createLinkId(), secret);
  for (const origin of [ORIGIN, "https://files.example"]) {
    assert.deepEqual(parseSendLink(`${origin}/r/${linkId}#${fragment}`, ORIGIN), {
      problem: EMAILED_LINK,
    });
  }
});

test("a pipe is read to its end for one link", async () => {
  const chunks = [url.slice(0, 30), `${url.slice(30)}\n`];
  assert.deepEqual(await readSendLink(Readable.from(chunks), ORIGIN), good);
  const more = [`${url}\n`, `${url}\n`];
  assert.deepEqual(await readSendLink(Readable.from(more), ORIGIN), { problem: NOT_A_SEND_LINK });
});

test("a pipe that gives too much is refused without being read further", async () => {
  let pulled = 0;
  async function* endless() {
    yield Buffer.from(url);
    while (pulled < 100) {
      pulled++;
      yield Buffer.alloc(MAX_LINK_BYTES / 4, " ");
    }
  }
  assert.deepEqual(await readSendLink(endless(), ORIGIN), { problem: NOT_A_SEND_LINK });
  assert.equal(pulled, 4);
});

/** Runs the prompt on a fake terminal that gives `typed`, and returns its answer and all it wrote. */
async function prompted(typed: string[]) {
  const stdin = Object.assign(new EventEmitter(), {
    setRawMode() {},
    resume() {},
    pause() {},
  });
  let shown = "";
  const result = promptSendLink(ORIGIN, {
    stdin: stdin as unknown as SecretPromptIo["stdin"],
    stderr: {
      write: (text: string) => {
        shown += text;
      },
    },
    events: new EventEmitter() as unknown as SecretPromptIo["events"],
  });
  for (const chunk of typed) {
    stdin.emit("data", Buffer.from(chunk));
  }
  return { result: await result, shown };
}

test("the prompt asks again after each refusal and shows nothing of what was typed", async () => {
  const { result, shown } = await prompted([
    `${secret}\r`,
    `${other}\r`,
    `\x1b[200~${url}\n\x1b[201~`,
    "\r",
  ]);
  assert.deepEqual(result, good);
  assert.equal(
    shown,
    `\x1b[?2004h${LINK_PROMPT}\r\n${NOT_A_SEND_LINK}\r\n${LINK_PROMPT}\r\n${otherProblem}\r\n${LINK_PROMPT}\r\n\x1b[?2004l`,
  );
});

test("Ctrl-C at the prompt gives no link", async () => {
  const { result } = await prompted([url, "\x03"]);
  assert.deepEqual(result, { cancelled: "ctrl-c" });
});
