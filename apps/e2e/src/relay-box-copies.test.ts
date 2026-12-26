import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../../../docs/runbooks/relay-box-copies.sh", import.meta.url),
);
const runbook = readFileSync(
  new URL("../../../docs/runbooks/relay-box-copies.md", import.meta.url),
  "utf8",
);
const bin = mkdtempSync(join(tmpdir(), "relay-box-copies-"));
after(() => rmSync(bin, { recursive: true, force: true }));
const log = join(bin, "aws.log");
const temp = join(bin, "temp");

const calls = [
  "GetInstanceAccessDetails",
  "DownloadDefaultKeyPair",
  "CreateInstanceSnapshot",
  "CreateDiskSnapshot",
  "CreateInstancesFromSnapshot",
  "CreateDiskFromSnapshot",
  "CopySnapshot",
  "ExportSnapshot",
];
const boundary = (denied: string[]) =>
  JSON.stringify({
    PolicyVersion: {
      Document: {
        Statement: [
          { Effect: "Deny", Action: "sts:TagSession", Resource: "*" },
          { Effect: "Deny", Action: denied.map((name) => `lightsail:${name}`), Resource: "*" },
        ],
      },
    },
  });
const live = "fidant-relay-sto-abc123";
const box = { name: live, blueprintId: "ubuntu", createdAt: "2026-12-14T10:00:00+01:00" };

// AWS_FAKE holds case branches that answer before the defaults: a clean account with eu-south-1 outside Lightsail and ap-east-1 off.
writeFileSync(
  join(bin, "aws"),
  `#!/bin/sh
echo "$*" >>'${log}'
eval "case \\"\\$*\\" in $AWS_FAKE
esac"
case "$*" in
*get-caller-identity*) echo '{"Account":"123456789012"}' ;;
*describe-regions*) echo '{"Regions":[{"RegionName":"eu-north-1","OptInStatus":"opt-in-not-required"},{"RegionName":"us-east-1","OptInStatus":"opt-in-not-required"},{"RegionName":"eu-south-1","OptInStatus":"opted-in"},{"RegionName":"ap-east-1","OptInStatus":"not-opted-in"}]}' ;;
*get-regions*) echo '{"regions":[{"name":"eu-north-1"},{"name":"us-east-1"},{"name":"ap-east-1"}]}' ;;
*get-policy-version*) echo '${boundary(calls)}' ;;
*get-policy*) echo '{"Policy":{"DefaultVersionId":"v3"}}' ;;
*get-static-ip*) echo '{"staticIp":{"attachedTo":"${live}"}}' ;;
*describe-stack-resources*) echo '{"StackResources":[{"ResourceType":"AWS::Lightsail::Instance","PhysicalResourceId":"${live}"}]}' ;;
*get-instances*eu-north-1*) echo '{"instances":[${JSON.stringify(box)}]}' ;;
*get-instances*) echo '{"instances":[]}' ;;
*get-instance-snapshots*) echo '{"instanceSnapshots":[]}' ;;
*get-disk-snapshots*) echo '{"diskSnapshots":[]}' ;;
*get-auto-snapshots*) echo '{"autoSnapshots":[]}' ;;
*get-disks*) echo '{"disks":[]}' ;;
*get-export-snapshot-records*) echo '{"exportSnapshotRecords":[]}' ;;
*describe-images*|*list-images*) echo '{"Images":[]}' ;;
*describe-snapshots*|*list-snapshots*) echo '{"Snapshots":[]}' ;;
*describe-volumes*|*list-volumes*) echo '{"Volumes":[]}' ;;
*describe-instances*) echo '{"Reservations":[]}' ;;
*lookup-events*) echo '{"Events":[]}' ;;
*) echo "unknown call" >&2; exit 252 ;;
esac
`,
);
chmodSync(join(bin, "aws"), 0o755);

const run = (fake = "") => {
  rmSync(log, { force: true });
  rmSync(temp, { recursive: true, force: true });
  spawnSync("mkdir", [temp]);
  const { status, stdout } = spawnSync("bash", [script], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: temp, AWS_FAKE: fake },
    encoding: "utf8",
  });
  assert.deepEqual(readdirSync(temp), [], "the raw answers are deleted");
  return { status, stdout, result: stdout.trimEnd().split("\n").at(-1) };
};
const answer = (pattern: string, body: unknown) =>
  `\n${pattern}) echo '${JSON.stringify(body)}'; exit 0 ;;`;
const refuse = (pattern: string, text: string, status = 254) =>
  `\n${pattern}) echo '${text}' >&2; exit ${status} ;;`;

const summary = [
  "boundary: denied",
  "relay box: known",
  ...[
    "instance-snapshots",
    "disk-snapshots",
    "auto-snapshots",
    "instances",
    "disks",
    "export-records",
    "images",
    "image-bin",
    "ebs-snapshots",
    "ebs-snapshot-bin",
    "volumes",
    "volume-bin",
    "ec2-instances",
    "region-switches",
  ].map((place) => `${place}: none`),
].join("\n");

test("an account without copies prints the lines the runbook gives, after a search of every Region that is on", () => {
  const { status, stdout, result } = run();
  assert.equal(status, 0);
  assert.equal(result, "Result: clean");
  assert.ok(stdout.includes(summary), stdout);
  assert.ok(runbook.replace(/^ +/gm, "").includes(summary));
  assert.match(stdout, /^Regions that are off, not searched: ap-east-1 $/m);
  const asked = readFileSync(log, "utf8");
  assert.doesNotMatch(asked, /--region ap-east-1/);
  assert.match(asked, /list-volumes-in-recycle-bin .*--region eu-south-1/);
  assert.doesNotMatch(asked, /lightsail .*--region eu-south-1/);
  assert.match(asked, new RegExp(`get-auto-snapshots --resource-name ${live} `));
});

test("the script calls nothing that writes", () => {
  run();
  const verbs = readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .map((line) => line.split(" ")[1] ?? "");
  assert.ok(verbs.length > 30);
  assert.deepEqual(
    verbs.filter((verb) => !/^(get|describe|list|lookup)-/.test(verb)),
    [],
  );
});

test("a copy in each place is listed and counted, and the relay box and its own system disk are not", () => {
  const at = "2026-12-01T00:00:00Z";
  const found: [place: string, pattern: string, body: unknown][] = [
    [
      "instance-snapshots",
      "*get-instance-snapshots*us-east-1*",
      { instanceSnapshots: [{ name: "x" }] },
    ],
    ["disk-snapshots", "*get-disk-snapshots*us-east-1*", { diskSnapshots: [{ name: "x" }] }],
    [
      "auto-snapshots",
      "*get-auto-snapshots*fidant-relay-sto-old*",
      { autoSnapshots: [{ date: "2026-12-20" }] },
    ],
    [
      "instances",
      "*get-instances*eu-north-1*",
      { instances: [box, { name: "fidant-relay-sto-old" }] },
    ],
    ["instances", "*get-instances*us-east-1*", { instances: [{ name: live }] }],
    [
      "disks",
      "*get-disks*eu-north-1*",
      {
        disks: [
          { name: "sys", isSystemDisk: true, attachedTo: live },
          { name: "x", attachedTo: live },
        ],
      },
    ],
    [
      "export-records",
      "*get-export-snapshot-records*us-east-1*",
      { exportSnapshotRecords: [{ name: "x" }] },
    ],
    [
      "images",
      "*describe-images*eu-south-1*",
      { Images: [{ ImageId: "ami-1", CreationDate: at }] },
    ],
    ["image-bin", "*list-images*eu-south-1*", { Images: [{ ImageId: "ami-1" }] }],
    ["ebs-snapshots", "*describe-snapshots*eu-south-1*", { Snapshots: [{ SnapshotId: "snap-1" }] }],
    ["ebs-snapshot-bin", "*list-snapshots*eu-south-1*", { Snapshots: [{ SnapshotId: "snap-1" }] }],
    ["volumes", "*describe-volumes*eu-south-1*", { Volumes: [{ VolumeId: "vol-1" }] }],
    ["volume-bin", "*list-volumes*eu-south-1*", { Volumes: [{ VolumeId: "vol-1" }] }],
    [
      "ec2-instances",
      "*describe-instances*eu-south-1*",
      { Reservations: [{ Instances: [{ InstanceId: "i-1" }] }] },
    ],
    [
      "region-switches",
      "*lookup-events*fidant-mgmt*",
      { Events: [{ EventName: "DisableRegion" }] },
    ],
  ];
  const { status, stdout, result } = run(
    found.map(([, pattern, body]) => answer(pattern, body)).join(""),
  );
  assert.equal(status, 1, stdout);
  assert.equal(result, `Result: FOUND ${found.length}. Nothing was deleted.`);
  assert.equal(stdout.match(/^found /gm)?.length, found.length, stdout);
  for (const place of new Set(found.map(([name]) => name))) {
    const count = found.filter(([name]) => name === place).length;
    assert.match(stdout, new RegExp(`^${place}: FOUND ${count}$`, "m"));
  }
});

test("a call that is refused, throttled, cut off, empty, unreadable or without its list is never none", () => {
  const arn = "arn:aws:sts::123456789012:assumed-role/X/someone@example.com";
  const cases: [place: string, call: string, fake: (pattern: string) => string, why: string][] = [
    [
      "images",
      "describe-images",
      (call) =>
        refuse(
          call,
          `An error occurred (UnauthorizedOperation) when calling the DescribeImages operation: User: ${arn} is not authorized`,
        ),
      "UnauthorizedOperation",
    ],
    [
      "image-bin",
      "list-images",
      (call) =>
        refuse(
          call,
          "aws: [ERROR]: An error occurred (RequestLimitExceeded) when calling the ListImagesInRecycleBin operation (reached max retries: 3): Request limit exceeded.",
        ),
      "RequestLimitExceeded",
    ],
    [
      "ebs-snapshots",
      "describe-snapshots",
      (call) => refuse(call, "Could not connect to the endpoint URL: x", 255),
      "Could not connect to the endpoint URL: x",
    ],
    [
      "ebs-snapshot-bin",
      "list-snapshots",
      (call) => refuse(call, `Odd failure for ${arn} someone@example.com 123456789012`, 255),
      "Odd failure for ARN ADDRESS ACCOUNT",
    ],
    ["volumes", "describe-volumes", (call) => `\n${call}) exit 0 ;;`, "no answer"],
    ["volume-bin", "list-volumes", (call) => `\n${call}) echo '{"Volumes":'; exit 0 ;;`, ""],
    ["ec2-instances", "describe-instances", (call) => answer(call, {}), "unreadable answer"],
    [
      "disk-snapshots",
      "get-disk-snapshots",
      (call) => answer(call, { diskSnapshots: null }),
      "unreadable answer",
    ],
    [
      "export-records",
      "get-export-snapshot-records",
      (call) => answer(call, { exportSnapshotRecords: [], nextPageToken: "t" }),
      "not every page was read",
    ],
  ];
  const { status, stdout, result } = run(
    cases.map(([, call, fake]) => fake(`*${call}*us-east-1*`)).join(""),
  );
  assert.equal(status, 2, stdout);
  assert.match(result ?? "", /^Result: NOT KNOWN\./);
  for (const [place, , , why] of cases) {
    assert.match(stdout, new RegExp(`^${place}: UNKNOWN, 1 of [23] calls failed, 0 found$`, "m"));
    assert.ok(stdout.includes(`failed  ${place}  us-east-1  ${why}`), stdout);
  }
  assert.doesNotMatch(stdout, /123456789012|someone@/);
});

test("the Recycle Bin's volumes are read page by page, and a repeated page token fails", () => {
  const pages = `
*list-volumes*next-token*two*eu-south-1*) echo '{"Volumes":[{"VolumeId":"vol-3"}]}'; exit 0 ;;
*list-volumes*next-token*one*eu-south-1*) echo '{"Volumes":[],"NextToken":"two"}'; exit 0 ;;
*list-volumes*eu-south-1*) echo '{"Volumes":[{"VolumeId":"vol-1"}],"NextToken":"one"}'; exit 0 ;;`;
  assert.match(run(pages).stdout, /^volume-bin: FOUND 2$/m);
  const loop = run(answer("*list-volumes*eu-south-1*", { Volumes: [], NextToken: "one" }));
  assert.match(loop.stdout, /^volume-bin: UNKNOWN, 1 of 3 calls failed, 0 found$/m);
});

test("automatic snapshots are unknown where the boxes or the disks could not be read", () => {
  for (const call of ["get-instances", "get-disks"]) {
    const { status, stdout } = run(
      refuse(`*${call}*eu-north-1*`, "An error occurred (ThrottlingException) when"),
    );
    assert.equal(status, 2);
    assert.match(stdout, /^auto-snapshots: UNKNOWN, 1 of 1 calls failed, 0 found$/m);
  }
});

test("without a known relay box every box counts, and the result is not known", () => {
  for (const fake of [
    answer("*get-static-ip*", { staticIp: { attachedTo: "fidant-relay-sto-theirs" } }),
    answer("*get-static-ip*", { staticIp: {} }),
    refuse("*describe-stack-resources*", "An error occurred (AccessDenied) when"),
  ]) {
    const { status, stdout } = run(fake);
    assert.equal(status, 2);
    assert.doesNotMatch(stdout, /^relay box: known$/m);
    assert.match(stdout, /^instances: FOUND 1$/m);
  }
});

test("a boundary that lacks one of the calls is not done, and one that is unread is not known", () => {
  const lacking = run(`\n*get-policy-version*) echo '${boundary(calls.slice(1))}'; exit 0 ;;`);
  assert.equal(lacking.status, 1);
  assert.match(lacking.stdout, /^boundary: NOT DENIED$/m);
  assert.match(lacking.result ?? "", /^Result: NOT DONE\./);
  const unread = run(refuse("*get-policy-version*", "An error occurred (AccessDenied) when"));
  assert.equal(unread.status, 2);
  assert.match(unread.stdout, /^boundary: UNKNOWN$/m);
});

test("without a sign-in or a full list of Regions nothing is searched", () => {
  for (const fake of [
    refuse(
      "*get-caller-identity*",
      "Error loading SSO Token: Token for fidant does not exist",
      255,
    ),
    refuse("*describe-regions*", "An error occurred (UnauthorizedOperation) when"),
    answer("*describe-regions*", { Regions: [] }),
    refuse("*lightsail*get-regions*", "An error occurred (AccessDeniedException) when"),
    answer("*lightsail*get-regions*", { regions: [{ name: "us-east-1" }] }),
  ]) {
    const { status, stdout, result } = run(fake);
    assert.equal(status, 2, stdout);
    assert.match(result ?? "", /^Result: NOT KNOWN\. Nothing was searched: /);
    assert.doesNotMatch(stdout, /: none$/m);
  }
});
