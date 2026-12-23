import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { load } from "js-yaml";
import {
  otherRun,
  projectName,
  relayHost,
  relayIp,
  serverImage,
  turnHost,
  turnIp,
  waitForOtherRun,
  winningJournald,
} from "./networks.ts";

const own = "/work/a/apps/e2e/networks/compose.yaml";
const theirs = "/work/b/apps/e2e/networks/compose.yaml";
const running = { Name: "fidant-e2e", Status: "running(9)", ConfigFiles: theirs };
const stopped = { Name: "fidant-e2e", Status: "exited(9)", ConfigFiles: theirs };

test("the project name is the one compose.yaml sets", () => {
  const compose = readFileSync(new URL("../../networks/compose.yaml", import.meta.url), "utf8");
  assert.equal(/^name: (\S+)$/m.exec(compose)?.[1], projectName);
});

test("every site address has the relays' names, so no test waits for the internet's DNS", () => {
  const { services } = load(
    readFileSync(new URL("../../networks/compose.yaml", import.meta.url), "utf8"),
  ) as { services: Record<string, { "<<": { extra_hosts?: Record<string, string> } }> };
  for (const site of ["net-a1", "net-a2", "net-b1"]) {
    assert.deepEqual(services[site]?.["<<"].extra_hosts, {
      [turnHost]: turnIp,
      [relayHost]: relayIp,
    });
  }
});

test("the relay image uses the Lightsail blueprint's Ubuntu, the server image .node-version's node", () => {
  const infra = readFileSync(new URL("../../../infra/src/relay.ts", import.meta.url), "utf8");
  const blueprint = /blueprintId: "ubuntu_(\d+)_(\d+)"/.exec(infra);
  assert.ok(blueprint, "apps/infra/src/relay.ts has no Ubuntu blueprintId");
  const relay = readFileSync(new URL("../../networks/relay/Dockerfile", import.meta.url), "utf8");
  assert.match(relay, new RegExp(`^FROM ubuntu:${blueprint[1]}\\.${blueprint[2]}@sha256:`, "m"));
  const nodeVersion = readFileSync(new URL("../../../../.node-version", import.meta.url), "utf8");
  assert.match(
    serverImage,
    new RegExp(`^node:${nodeVersion.trim()}\\.[\\w.-]+@sha256:[0-9a-f]{64}$`),
  );
});

test("the CLI image installs the node-datachannel prebuild of apps/cli's version, checked against pnpm-lock.yaml, on the pinned node", () => {
  const cli = JSON.parse(
    readFileSync(new URL("../../../cli/package.json", import.meta.url), "utf8"),
  ) as { dependencies: Record<string, string> };
  const version = cli.dependencies["node-datachannel"];
  assert.match(version ?? "", /^\d+\.\d+\.\d+$/, "apps/cli pins node-datachannel exactly");
  const dockerfile = readFileSync(
    new URL("../../networks/cli/Dockerfile", import.meta.url),
    "utf8",
  );
  const installed = [...dockerfile.matchAll(/@node-datachannel\/[\w$-]+@([^"\s]+)/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(installed, [version]);
  // Each architecture's expected sum is the sha512 pnpm-lock.yaml records for that prebuild.
  const sums = Object.fromEntries(
    [...dockerfile.matchAll(/^ {4}\w+\) a=(\w+); sum=(sha512-[\w+/=]+);; \\$/gm)].map((match) => [
      match[1],
      match[2],
    ]),
  );
  assert.deepEqual(Object.keys(sums).sort(), ["arm64", "x64"]);
  const lock = load(
    readFileSync(new URL("../../../../pnpm-lock.yaml", import.meta.url), "utf8"),
  ) as { packages: Record<string, { resolution: { integrity: string } } | undefined> };
  for (const [arch, sum] of Object.entries(sums)) {
    assert.equal(
      sum,
      lock.packages[`@node-datachannel/linux-${arch}-gnu@${version}`]?.resolution.integrity,
      `the ${arch} sum is pnpm-lock.yaml's`,
    );
  }
  // The build compares the packed tarball with the sum before it installs that tarball.
  assert.match(dockerfile, /\[ "\$got" = "\$sum" \] \|\| \{[^}]*exit 1; \}/);
  assert.match(dockerfile, /npm install [^\n]*--ignore-scripts "\.\/\$f"/);
  // Built on the image node/Dockerfile pins, which compose.yaml passes in.
  assert.match(dockerfile, /^ARG NODE_IMAGE\nFROM \$\{NODE_IMAGE\}$/m);
  const compose = readFileSync(new URL("../../networks/compose.yaml", import.meta.url), "utf8");
  assert.match(compose, /^ {8}NODE_IMAGE: \$\{FIDANT_E2E_NODE_IMAGE:\?\}$/m);
});

test("winningJournald takes the last value read and lists the files", () => {
  const output = [
    "# /etc/systemd/journald.conf",
    "[Journal]",
    "#ForwardToSyslog=no",
    "MaxFileSec=1month",
    "",
    "# /usr/lib/systemd/journald.conf.d/syslog.conf",
    "[Journal]",
    "ForwardToSyslog=yes",
    "",
    "# /etc/systemd/journald.conf.d/zz-retention.conf",
    "[Journal]",
    "ForwardToSyslog=no",
    "MaxFileSec=1day",
    "[Other]",
    "MaxFileSec=9day",
  ].join("\n");
  const { files, settings } = winningJournald(output);
  assert.deepEqual(files, [
    "/etc/systemd/journald.conf",
    "/usr/lib/systemd/journald.conf.d/syslog.conf",
    "/etc/systemd/journald.conf.d/zz-retention.conf",
  ]);
  assert.deepEqual(
    settings,
    new Map([
      ["MaxFileSec", "1day"],
      ["ForwardToSyslog", "no"],
    ]),
  );
});

test("nothing up: no other run", () => {
  assert.equal(otherRun([], own), undefined);
});

test("this checkout's leftovers are not another run", () => {
  assert.equal(otherRun([{ ...running, ConfigFiles: own }], own), undefined);
});

test("this checkout's leftovers with the CI cache file are not another run", () => {
  const files = `${own},/work/a/apps/e2e/networks/compose.gha-cache.yaml`;
  assert.equal(otherRun([{ ...running, ConfigFiles: files }], own), undefined);
});

test("another checkout's compose project is another run", () => {
  const projects = [{ Name: "unrelated", Status: "running(1)", ConfigFiles: own }, running];
  assert.deepEqual(otherRun(projects, own), { file: theirs, stopped: false });
});

test("another checkout's stopped project is a run that no longer runs", () => {
  assert.deepEqual(otherRun([stopped], own), { file: theirs, stopped: true });
});

test("a project whose containers are still being created is not stopped", () => {
  const created = { ...running, Status: "created(9)" };
  assert.deepEqual(otherRun([created], own), { file: theirs, stopped: false });
});

test("a project partly stopped still runs", () => {
  const partly = { ...running, Status: "running(2), exited(7)" };
  assert.deepEqual(otherRun([partly], own), { file: theirs, stopped: false });
});

test("a project with no compose file listed is another run", () => {
  assert.equal(otherRun([{ ...running, ConfigFiles: "" }], own)?.file, "an unknown checkout");
});

test("another project name is not a run", () => {
  assert.equal(otherRun([{ ...running, Name: "unrelated" }], own), undefined);
});

// The real compose file is this checkout's, so `theirs` is never it.
const fast = { intervalMs: 1, logEveryMs: 0 };

test("the wait returns at once, saying nothing, when no other run is up", async () => {
  const lines: string[] = [];
  await waitForOtherRun({ ...fast, list: () => [], log: (line) => lines.push(line) });
  assert.deepEqual(lines, []);
});

test("the wait says what it waits for, and starts once the other run ends", async () => {
  const lists = [[running], [running], []];
  const lines: string[] = [];
  await waitForOtherRun({
    ...fast,
    list: () => lists.shift() ?? [],
    log: (line) => lines.push(line),
  });
  assert.equal(lines.length, 3);
  assert.match(lines[0] ?? "", /^Waiting for another pnpm e2e:networks run, from \/work\/b\//);
  assert.match(lines[2] ?? "", /^The other pnpm e2e:networks run ended after \d+ s; starting\.$/);
});

test("the wait fails on a run that left only stopped containers on two checks", async () => {
  const lists = [[running], [stopped], [stopped]];
  await assert.rejects(
    waitForOtherRun({ ...fast, list: () => lists.shift() ?? [running], log: () => {} }),
    /left stopped containers, on two checks.*docker compose -p fidant-e2e down/,
  );
  assert.deepEqual(lists, []);
});

test("the wait goes on through one check of stopped containers, as in a teardown", async () => {
  const lists = [[running], [stopped], []];
  await waitForOtherRun({ ...fast, list: () => lists.shift() ?? [running], log: () => {} });
  assert.deepEqual(lists, []);
});

test("the wait logs once per logEveryMs, not once per check", async () => {
  const lists = [[running], [running], [running], [running], []];
  const lines: string[] = [];
  await waitForOtherRun({
    intervalMs: 1,
    logEveryMs: 60_000,
    list: () => lists.shift() ?? [],
    log: (line) => lines.push(line),
  });
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? "", /^Waiting for another/);
  assert.match(lines[1] ?? "", /^The other pnpm e2e:networks run ended/);
});

test("the wait gives up on a run that outlasts the timeout", async () => {
  await assert.rejects(
    waitForOtherRun({ ...fast, timeoutMs: 0, list: () => [running], log: () => {} }),
    /still runs after 0 min of waiting/,
  );
});
