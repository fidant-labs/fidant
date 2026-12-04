import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  openShareMenu,
  SHARE_ICON_PNG_BASE64,
  SHARE_SCRIPT,
  SHARE_TITLE,
  shareOffered,
} from "./share-menu.ts";

const URL = "https://fidant.se/r/abc#key-part";

type Behaviour = "opens" | "missing" | "exits" | "silent";

/** A spawn whose helper behaves as `behaviour` says, recording how it was run and fed. */
function fakeSpawn(behaviour: Behaviour) {
  const calls: { command: string; args: readonly string[]; options: unknown }[] = [];
  const written: string[] = [];
  const kills: (string | undefined)[] = [];
  const run = ((command: string, args: readonly string[], options: unknown) => {
    calls.push({ command, args, options });
    const child = new EventEmitter() as EventEmitter & {
      stdin: EventEmitter & { end(text: string): void };
      stdout: PassThrough;
      kill(signal?: string): boolean;
    };
    const stdin = new EventEmitter() as EventEmitter & { end(text: string): void };
    stdin.end = (text: string) => {
      if (behaviour === "missing") {
        setImmediate(() =>
          stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" })),
        );
      } else {
        written.push(text);
      }
    };
    child.stdin = stdin;
    child.stdout = new PassThrough();
    child.kill = (signal?: string) => {
      kills.push(signal);
      setImmediate(() => child.emit("close", null));
      return true;
    };
    setImmediate(() => {
      if (behaviour === "missing") {
        // A missing command can emit both `error` and `close`.
        child.emit(
          "error",
          Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT" }),
        );
        child.emit("close", -2);
      } else if (behaviour === "exits") {
        child.emit("close", 2);
      } else if (behaviour === "opens") {
        // Split across chunks, as a pipe may deliver it.
        child.stdout.write("op");
        setImmediate(() => child.stdout.write("en\n"));
      }
    });
    return child;
  }) as unknown as typeof spawn;
  return { run, calls, written, kills };
}

test("the share menu is offered only on macOS", () => {
  assert.equal(shareOffered("darwin"), true);
  for (const platform of ["linux", "win32", "freebsd"] as const) {
    assert.equal(shareOffered(platform), false);
  }
});

test("the link goes to the helper on stdin, never in its arguments", async () => {
  const fake = fakeSpawn("opens");
  const start = openShareMenu(URL, fake.run);
  const menu = await start.ready;
  assert.equal(menu.opened, true);
  assert.equal(fake.calls.length, 1);
  const call = fake.calls[0];
  assert.equal(call?.command, "osascript");
  assert.deepEqual(call?.args, ["-l", "JavaScript", "-e", SHARE_SCRIPT]);
  for (const arg of call?.args ?? []) {
    assert.ok(!arg.includes(URL));
    assert.ok(!arg.includes("key-part"));
  }
  assert.deepEqual(call?.options, { stdio: ["pipe", "pipe", "ignore"] });
  assert.deepEqual(fake.written, [URL]);
  start.close();
  assert.deepEqual(fake.kills, ["SIGTERM"]);
  assert.equal(await menu.done, null);
});

test("closing before the helper settles kills it at once", async () => {
  const fake = fakeSpawn("silent");
  const start = openShareMenu(URL, fake.run, 60_000);
  start.close();
  assert.deepEqual(fake.kills, ["SIGTERM"]);
  assert.equal((await start.ready).opened, false);
});

test("a missing osascript settles once, not opened", async () => {
  const fake = fakeSpawn("missing");
  let settled = 0;
  const menu = await openShareMenu(URL, fake.run).ready.then((m) => {
    settled += 1;
    return m;
  });
  assert.equal(menu.opened, false);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(settled, 1);
  assert.equal(fake.calls.length, 1);
  assert.equal(await menu.done, null);
});

test("a helper that ends before it opens the menu is not opened", async () => {
  const fake = fakeSpawn("exits");
  const menu = await openShareMenu(URL, fake.run).ready;
  assert.equal(menu.opened, false);
  assert.equal(await menu.done, 2);
});

test("a helper that says nothing in time is killed and not opened", async () => {
  const fake = fakeSpawn("silent");
  const menu = await openShareMenu(URL, fake.run, 20).ready;
  assert.equal(menu.opened, false);
  assert.deepEqual(fake.kills, ["SIGTERM"]);
  assert.equal(await menu.done, null);
});

test("the script reads the link from stdin and gives the picker an NSArray", () => {
  assert.match(SHARE_SCRIPT, /fileHandleWithStandardInput/);
  assert.match(SHARE_SCRIPT, /NSSharingServicePicker/);
  assert.match(SHARE_SCRIPT, /arrayWithObject/);
  assert.doesNotMatch(SHARE_SCRIPT, /argv|arguments|NSProcessInfo/);
});

test("the script wraps the link in a preview item, so the menu fetches nothing for its card", () => {
  assert.match(
    SHARE_SCRIPT,
    /^const (\w+) = \$\.NSPreviewRepresentingActivityItem\.alloc\.initWithItemTitleImageIcon\(\s*url,[\s\S]*^const picker = \$\.NSSharingServicePicker\.alloc\.initWithItems\(\$\.NSArray\.arrayWithObject\(\1\)\);/m,
  );
  assert.doesNotMatch(SHARE_SCRIPT, /arrayWithObject\(url\)/);
  assert.ok(SHARE_SCRIPT.includes(`$(${JSON.stringify(SHARE_TITLE)})`));
  assert.ok(SHARE_SCRIPT.includes(`$(${JSON.stringify(SHARE_ICON_PNG_BASE64)})`));
});

test("the card's icon is the page's apple-touch-icon.png", async () => {
  const png = await readFile(join(import.meta.dirname, "../../web/public/apple-touch-icon.png"));
  assert.equal(SHARE_ICON_PNG_BASE64, png.toString("base64"));
});

test("the card's title is the receive page's link-preview title", async () => {
  const site = await readFile(join(import.meta.dirname, "../../web/src/i18n/site-en.ts"), "utf8");
  assert.ok(site.includes(`receiveTitle: ${JSON.stringify(SHARE_TITLE)},`));
});

test("the real script's preview item holds the whole link and the icon, with no window", {
  skip: process.platform !== "darwin",
}, async () => {
  // Only the lines that build the item, run on a test link: nothing here opens a menu.
  const start = SHARE_SCRIPT.indexOf("const icon = ");
  const end = SHARE_SCRIPT.indexOf("const picker = ");
  assert.ok(start > 0 && end > start);
  const link = "https://fidant.test/r/abc#key-part";
  const script = `ObjC.import("AppKit");
const url = $.NSURL.URLWithString(${JSON.stringify(link)});
${SHARE_SCRIPT.slice(start, end)}
[item.item.absoluteString.js, item.title.js, icon.size.width > 0].join(" ");`;
  const { stdout } = await promisify(execFile)("osascript", ["-l", "JavaScript", "-e", script]);
  assert.equal(stdout.trim(), `${link} ${SHARE_TITLE} true`);
});

test("the real script refuses anything but an https link, before any window", {
  skip: process.platform !== "darwin",
}, async () => {
  for (const input of ["not a link", "", "https://a b", "http://fidant.se/r/abc"]) {
    const child = spawn("osascript", ["-l", "JavaScript", "-e", SHARE_SCRIPT], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    let said = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      said += chunk;
    });
    child.stdin.end(input);
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    assert.equal(code, 2, input);
    assert.equal(said, "", input);
  }
});

test("the script holds its picker delegate in a top-level binding, since the property is weak", () => {
  assert.match(
    SHARE_SCRIPT,
    /^const (\w+) = \$\.FidantShareDelegate\.alloc\.init;[\s\S]*^picker\.delegate = \1;/m,
  );
  assert.doesNotMatch(SHARE_SCRIPT, /picker\.delegate = \$\./);
});

test("the script's orphan and cap timers run in the common modes, so they fire while the menu is open", () => {
  for (const selector of ["orphan:", "cap:"]) {
    assert.match(
      SHARE_SCRIPT,
      new RegExp(
        `addTimerForMode\\(\\s*\\$\\.NSTimer\\.timerWith\\w+\\([^)]*"${selector}"[^)]*\\),\\s*\\$\\.NSRunLoopCommonModes`,
      ),
      selector,
    );
    assert.doesNotMatch(
      SHARE_SCRIPT,
      new RegExp(`scheduledTimer\\w*\\([^)]*"${selector}"`),
      selector,
    );
  }
});
