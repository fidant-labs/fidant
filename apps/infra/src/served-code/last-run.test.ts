import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { checkLastRun } from "./last-run.mts";

const now = new Date("2026-12-26T12:00:00Z");
const asked: string[] = [];
const check = (runs: object[], status = 200) =>
  checkLastRun(async (url) => {
    asked.push(String(url));
    return Response.json({ workflow_runs: runs }, { status });
  }, now);

test("a good run that started within 2 hours passes", async () => {
  await check([{ created_at: "2026-12-26T10:00:01Z" }]);
  assert.deepEqual(asked, [
    "https://api.github.com/repos/fidant-labs/fidant/actions/workflows/served-code.yml/runs?event=schedule&status=success&per_page=1",
  ]);
  assert.ok(
    existsSync(new URL("../../../../.github/workflows/served-code.yml", import.meta.url)),
    "the workflow the address names",
  );
});

test("an older good run, none, a bad date or a refusal from GitHub throws", async () => {
  await assert.rejects(check([{ created_at: "2026-12-26T10:00:00Z" }]), /started 2026-12-26T10/);
  await assert.rejects(check([]), /started never/);
  await assert.rejects(check([{ created_at: "soon" }]), /started soon/);
  await assert.rejects(check([{ created_at: "2026-12-26T11:59:00Z" }], 403), /answered 403/);
});
