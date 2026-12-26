import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { cliCompatGrep, cliCompatSpecs, groups, pickGroup } from "./groups.ts";

const specs = readdirSync(new URL("../tests/", import.meta.url)).filter((name) =>
  name.endsWith(".spec.ts"),
);
const grouped = Object.values(groups).flat();

test("every spec but networks.spec.ts is in exactly one group", () => {
  const missing = specs.filter((name) => name !== "networks.spec.ts" && !grouped.includes(name));
  assert.deepEqual(missing, [], "add each new spec in tests/ to a group in src/groups.ts");
  const twice = grouped.filter((name, index) => grouped.indexOf(name) !== index);
  assert.deepEqual(twice, [], "a spec in two groups runs twice");
});

test("every group names only specs that exist, and never networks.spec.ts", () => {
  assert.deepEqual(
    grouped.filter((name) => !specs.includes(name)),
    [],
  );
  assert.ok(!grouped.includes("networks.spec.ts"), "pnpm e2e:networks runs networks.spec.ts");
});

test("FIDANT_E2E_GROUP takes a group's name or nothing", () => {
  assert.equal(pickGroup(undefined), undefined);
  assert.equal(pickGroup(""), undefined);
  assert.equal(pickGroup("trust"), "trust");
  assert.throws(() => pickGroup("nope"), /transfer, trust, pages, not "nope"/);
  assert.throws(() => pickGroup("toString"), /not "toString"/);
});

test("the CLI compat specs exist and are in the transfer group", () => {
  assert.ok(cliCompatSpecs.length > 0);
  for (const name of cliCompatSpecs) {
    assert.ok(specs.includes(name), `${name} is in tests/`);
    assert.ok((groups.transfer as readonly string[]).includes(name), `${name} is in transfer`);
  }
});

test("the CLI compat grep takes every top-level test and describe that starts a CLI", () => {
  const grep = new RegExp(cliCompatGrep, "i");
  for (const name of cliCompatSpecs) {
    const source = readFileSync(new URL(`../tests/${name}`, import.meta.url), "utf8");
    const starting = source
      .split(/^(?=test(?:\.describe)?\(|for \()/m)
      .slice(1)
      .filter((block) => /\b(?:startCli|startMenu|startHandoff|needsCliAfter)\(/.test(block));
    assert.ok(starting.length > 0, `${name} starts a CLI`);
    for (const block of starting) {
      const title = block.split("\n", 1)[0];
      assert.match(`${name} ${title}`, grep, "name the CLI in the title, or cli-compat skips it");
    }
  }
});
