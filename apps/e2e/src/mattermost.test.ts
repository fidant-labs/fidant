import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { en } from "../../web/src/i18n/site-en.ts";
import { sv } from "../../web/src/i18n/site-sv.ts";

const plugin = new URL("../../mattermost/", import.meta.url);
const toolchain = /^toolchain (go\S+)$/m.exec(readFileSync(new URL("go.mod", plugin), "utf8"))?.[1];

function go(...args: string[]) {
  assert.ok(toolchain, "apps/mattermost/go.mod names no toolchain");
  const run = spawnSync("go", args, {
    cwd: fileURLToPath(plugin),
    env: { ...process.env, GOTOOLCHAIN: toolchain },
    encoding: "utf8",
    timeout: 600_000,
  });
  if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
    assert.fail("Install Go (AGENTS.md, Prerequisites)");
  }
  assert.equal(run.status, 0, `go ${args.join(" ")}:\n${run.stdout}${run.stderr}`);
}

test("the Mattermost plugin passes go vet and go test with the toolchain go.mod pins", () => {
  go("vet", "./...");
  go("test", "./...");
});

test("the plugin posts the page's fixed line and leads its reply as Slack's does", () => {
  const texts = JSON.parse(readFileSync(new URL("texts.json", plugin), "utf8"));
  assert.equal(texts.en.line, en.send.chatLine);
  assert.equal(texts.sv.line, sv.send.chatLine);
  const slack = readFileSync(new URL("../../server/src/slack.ts", import.meta.url), "utf8");
  assert.ok(slack.includes(`"${texts.en.secret}"`), texts.en.secret);
  assert.ok(slack.includes(`"${texts.en.file}"`), texts.en.file);
});
