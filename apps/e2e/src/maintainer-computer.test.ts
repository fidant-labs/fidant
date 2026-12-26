import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../../../docs/runbooks/maintainer-computer.sh", import.meta.url),
);
const bin = mkdtempSync(join(tmpdir(), "maintainer-computer-"));
after(() => rmSync(bin, { recursive: true, force: true }));
const stateFile = join(bin, "state.json");
const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), body);
  chmodSync(join(bin, name), 0o755);
};
stub("date", '#!/bin/sh\necho "$NOW"\n');
stub("sleep", "#!/bin/sh\n");
// Answers each call as the CLI would after its --query, and keeps what the script changes.
stub(
  "aws",
  `#!${process.execPath}
const { readFileSync, writeFileSync } = require("node:fs");
const argv = process.argv.slice(2);
const at = (flag) => argv[argv.indexOf(flag) + 1];
const s = JSON.parse(readFileSync(${JSON.stringify(stateFile)}, "utf8"));
const profile = at("--profile");
const out = (value) => console.log(typeof value === "string" ? value : JSON.stringify(value));
const die = (why) => { console.error("An error occurred (" + why + ") for " + s.accounts[profile]); process.exit(254); };
if (!s.accounts[profile]) die("NoProfile");
s.calls.push(argv.slice(0, 2).join(" "));
const glob = (text, pattern) => new RegExp("^" + pattern.split("*").map((p) => p.replace(/[.+?^\${}()|[\\]\\\\]/g, "\\\\$&")).join(".*") + "$").test(text ?? "");
const user = s.users.find((u) => argv.join(" ").includes(u.id));
const set = s.sets.find((p) => p.arn === at("--permission-set-arn"));
const roles = s.roles[profile] ?? [];
const role = roles.find((r) => r.RoleName === at("--role-name"));
const commands = {
  "sts get-caller-identity": () => s.me[profile] ? out(s.accounts[profile] + "\\tarn:aws:sts::" + s.accounts[profile] + ":assumed-role/AWSReservedSSO_Admin_0123456789abcdef/" + s.me[profile]) : die("Expired"),
  "organizations describe-organization": () => out(s.accounts["fidant-mgmt"]),
  "sso-admin list-instances": () => out({ Instances: [{ InstanceArn: "arn:instance", IdentityStoreId: "d-1", OwnerAccountId: s.accounts["fidant-mgmt"] }] }),
  "identitystore get-user-id": () => { const u = s.users.find((x) => x.name === JSON.parse(at("--alternate-identifier")).UniqueAttribute.AttributeValue); u ? out(u.id) : die("ResourceNotFoundException"); },
  "identitystore describe-user": () => out(at("--query") === "UserStatus" ? user.status : user.name),
  "identitystore list-users": () => out(s.users.map((u) => [u.name, u.status])),
  "identitystore list-group-memberships-for-member": () => out({ GroupMemberships: user.groups.map((g) => ({ MembershipId: "m-" + g, GroupId: g })) }),
  "identitystore describe-group": () => out(at("--group-id")),
  "identitystore delete-group-membership": () => { for (const u of s.users) if (u.name !== s.me[profile]) u.groups = u.groups.filter((g) => "m-" + g !== at("--membership-id")); },
  "sso-admin list-permission-sets": () => out(s.sets.map((p) => p.arn)),
  "sso-admin describe-permission-set": () => out(set.name),
  "sso-admin get-inline-policy-for-permission-set": () => out({ InlinePolicy: set.inline }),
  "sso-admin put-inline-policy-to-permission-set": () => { if (s.conflicts-- > 0) { writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(s)); die("ConflictException"); } set.inline = at("--inline-policy"); },
  "sso-admin delete-inline-policy-from-permission-set": () => { set.inline = ""; },
  "sso-admin list-accounts-for-provisioned-permission-set": () => out(Object.values(s.accounts)),
  "sso-admin provision-permission-set": () => { set.live = set.inline; out("r-1"); },
  "sso-admin describe-permission-set-provisioning-status": () => out(s.provisioning),
  "sso-admin list-account-assignments-for-principal": () => out({ AccountAssignments: [...user.assignments.map((a) => ({ AccountId: s.accounts[a], PermissionSetArn: s.sets[0].arn, PrincipalId: user.id, PrincipalType: "USER" })), ...user.groups.map((g) => ({ AccountId: "1", PermissionSetArn: "x", PrincipalId: g, PrincipalType: "GROUP" }))] }),
  "sso-admin delete-account-assignment": () => { user.assignments = user.assignments.filter((a) => s.accounts[a] !== at("--target-id")); out("r-2"); },
  "sso-admin describe-account-assignment-deletion-status": () => out("SUCCEEDED"),
  "iam list-roles": () => argv.includes("--path-prefix") ? out(["arn:aws:iam::" + s.accounts[profile] + ":role/aws-reserved/sso.amazonaws.com/AWSReservedSSO_Admin_0123456789abcdef"]) : out({ Roles: roles }),
  "iam put-role-policy": () => { role.policy = JSON.parse(at("--policy-document")); },
  "iam get-role-policy": () => role.policy ? out(role.policy.Statement[0].Condition.DateLessThan["aws:TokenIssueTime"]) : die("NoSuchEntity"),
  "iam list-role-policies": () => out(role.policy ? "True" : "False"),
  "iam delete-role-policy": () => { delete role.policy; },
  "iam simulate-principal-policy": () => { const id = at("--context-entries").split(",")[1].split("=")[1]; const live = s.sets[0].live ? JSON.parse(s.sets[0].live).Statement : []; out(live.some((x) => x.Effect === "Deny" && (x.Condition?.StringEquals?.["identitystore:userId"] ?? []).includes(id)) ? "explicitDeny" : "allowed"); },
  "cloudformation describe-stacks": () => out("trail-group"),
  "logs filter-log-events": () => {
    const terms = [...at("--filter-pattern").matchAll(/\\(\\$\\.([\\w.]+) = "([^"]*)"\\)/g)];
    if (at("--filter-pattern").length > 1024 || terms.length === 0) die("InvalidParameterException");
    out(s.events.filter((e) => Date.parse(e.eventTime) >= Number(at("--start-time")) && terms.some(([, path, value]) => glob(path.split(".").reduce((o, k) => o?.[k], e), value))).map((e) => JSON.stringify(e)));
  },
};
const command = commands[argv.slice(0, 2).join(" ")];
if (!command) die("Unknown " + argv.slice(0, 2).join(" "));
command();
writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(s));
`,
);

const start = 1_800_000_000;
const cutoff = start + 600;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString().replace(".000", "");
const own = { Sid: "Own", Effect: "Deny", Action: "s3:DeleteBucket", Resource: "*" };
const trusts = (principal: unknown) => ({
  Statement: [{ Effect: "Allow", Principal: principal, Action: "sts:AssumeRole" }],
});
const roles = (account: string) => [
  {
    RoleName: "OrganizationAccountAccessRole",
    Path: "/",
    AssumeRolePolicyDocument: trusts({ AWS: "arn:aws:iam::111111111111:root" }),
  },
  {
    RoleName: `cdk-x-deploy-role-${account}`,
    Path: "/",
    AssumeRolePolicyDocument: trusts({ AWS: `arn:aws:iam::${account}:root` }),
  },
  {
    RoleName: `cdk-x-cfn-exec-role-${account}`,
    Path: "/",
    AssumeRolePolicyDocument: trusts({ Service: "cloudformation.amazonaws.com" }),
  },
  {
    RoleName: "fidant-ci-deploy",
    Path: "/",
    AssumeRolePolicyDocument: trusts({ Federated: "github" }),
  },
  {
    RoleName: "AWSReservedSSO_Admin_0123456789abcdef",
    Path: "/aws-reserved/sso.amazonaws.com/",
    AssumeRolePolicyDocument: trusts({ AWS: "x" }),
  },
];
// biome-ignore lint/suspicious/noExplicitAny: the stub's state is read and changed freely by the tests.
type State = any;
const fresh = (): State => ({
  accounts: {
    "fidant-mgmt": "111111111111",
    "fidant-dns": "222222222222",
    "fidant-poc": "333333333333",
  },
  me: { "fidant-mgmt": "runner", "fidant-dns": "runner", "fidant-poc": "runner" },
  users: [
    { id: "id-runner", name: "runner", status: "ENABLED", groups: ["admins"], assignments: [] },
    {
      id: "id-exposed",
      name: "a.exposed@x.se",
      status: "ENABLED",
      groups: ["admins"],
      assignments: ["fidant-poc"],
    },
    { id: "id-second", name: "second", status: "ENABLED", groups: [], assignments: [] },
  ],
  sets: [
    {
      arn: "arn:set",
      name: "Admin",
      inline: JSON.stringify({ Version: "2012-10-17", Statement: own }),
      live: "",
    },
  ],
  roles: {
    "fidant-mgmt": [],
    "fidant-dns": roles("222222222222"),
    "fidant-poc": roles("333333333333"),
  },
  events: [],
  provisioning: "SUCCEEDED",
  conflicts: 0,
  calls: [],
});
const load = (): State => JSON.parse(readFileSync(stateFile, "utf8"));
const change = (edit: (s: State) => void) => {
  const s = load();
  edit(s);
  writeFileSync(stateFile, JSON.stringify(s));
};
const run = (now: number, ...args: string[]) =>
  spawnSync("bash", [script, ...args], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, NOW: String(now) },
    encoding: "utf8",
  });
const lines = (result: { stdout: string }) => result.stdout.trimEnd().split("\n").slice(1);
const writes = () =>
  load().calls.filter((c: string) => /^\S+ (put|delete|provision)-/.test(c)).length;
const disable = () =>
  change((s) => {
    s.users[1].status = "DISABLED";
  });
const event = (seconds: number, fields: object) => ({
  eventID: `${seconds}-${JSON.stringify(fields).length}`,
  eventTime: iso(seconds),
  awsRegion: "eu-north-1",
  recipientAccountId: "333333333333",
  eventSource: "iam.amazonaws.com",
  readOnly: false,
  ...fields,
});
const session = (issuer: string, name: string, issued: number) => ({
  type: "AssumedRole",
  principalId: `AROAX:${name}`,
  sessionContext: {
    sessionIssuer: { userName: issuer },
    attributes: { creationDate: iso(issued) },
  },
});

beforeEach(() => writeFileSync(stateFile, JSON.stringify(fresh())));

test("it refuses to end the runner's own access, an unknown user and a profile of another user, and changes nothing", () => {
  assert.match(
    run(start, "end", "runner").stdout,
    /runner is your own user, so nothing was changed\n$/,
  );
  assert.match(
    run(start, "end", "nobody").stdout,
    /Identity Center: found no user nobody; who lists them\n$/,
  );
  assert.match(run(start, "end").stdout, /^usage: /);
  assert.match(run(start, "end", "a.exposed@x.se", "all").stdout, /^usage: /);
  change((s) => {
    s.me["fidant-dns"] = "a.exposed@x.se";
  });
  const mixed = run(start, "end", "second");
  assert.equal(mixed.stdout, "sign-in: the profiles sign in as different users\n");
  assert.equal(mixed.status, 1);
  assert.equal(writes(), 0);
});

test("an error from AWS keeps its reason and loses the account ID", () => {
  change((s) => {
    s.me["fidant-dns"] = "";
  });
  assert.equal(
    run(start, "who").stdout,
    "An error occurred (Expired) for ACCOUNT\nsign-in: the profile fidant-dns has no session; run aws sso login --sso-session fidant\n",
  );
});

test("end denies the user beside the permission set's own policy, removes their access and revokes the roles a sign-in can take", () => {
  change((s) => {
    s.conflicts = 2;
  });
  const result = run(start, "end", "a.exposed@x.se");
  assert.deepEqual(
    lines(result).filter((l) => !l.startsWith("An error")),
    [
      "denied a.exposed@x.se in the permission set Admin, in 3 accounts",
      "removed a.exposed@x.se from the group admins",
      "removed a.exposed@x.se's own assignment of Admin in one account",
      "revoked 0 roles in fidant-mgmt",
      "revoked 2 roles in fidant-poc",
      "revoked 2 roles in fidant-dns",
      `done, cut-off ${iso(cutoff)}`,
    ],
  );
  assert.equal(result.status, 0);
  const s = load();
  assert.deepEqual(JSON.parse(s.sets[0].live).Statement, [
    own,
    {
      Sid: "FidantDenyExposedId",
      Effect: "Deny",
      Action: "*",
      Resource: "*",
      Condition: { StringEquals: { "identitystore:userId": ["id-exposed"] } },
    },
    {
      Sid: "FidantDenyExposedName",
      Effect: "Deny",
      Action: "*",
      Resource: "*",
      Condition: { StringLike: { "aws:userid": ["*:a.exposed@x.se"] } },
    },
  ]);
  assert.deepEqual(s.users[1].groups, []);
  assert.deepEqual(s.users[1].assignments, []);
  assert.deepEqual(s.users[0].groups, ["admins"]);
  assert.deepEqual(
    s.roles["fidant-poc"].filter((r: State) => r.policy).map((r: State) => r.RoleName),
    ["OrganizationAccountAccessRole", "cdk-x-deploy-role-333333333333"],
  );
});

test("end goes on past a failed step, and doesn't print done", () => {
  change((s) => {
    s.provisioning = "FAILED";
  });
  const result = run(start, "end", "a.exposed@x.se");
  assert.match(result.stdout, /FAILED to deny in the permission set Admin\n/);
  assert.match(result.stdout, /revoked 2 roles in fidant-dns\nnot done: run end again\n$/);
  assert.equal(result.status, 1);
});

test("check prints ended only after the wait, with the user disabled and no live call", () => {
  run(start, "end", "a.exposed@x.se");
  assert.match(
    run(cutoff + 800, "check", "a.exposed@x.se").stdout,
    /too early: run it again in 100 seconds\n$/,
  );
  assert.deepEqual(lines(run(cutoff + 900, "check", "a.exposed@x.se")), [
    "a.exposed@x.se is ENABLED, not DISABLED",
    "not ended",
  ]);
  disable();
  change((s) => {
    s.events = [
      event(cutoff - 1, {
        eventName: "Before",
        userIdentity: session("AWSReservedSSO_Admin_1", "a.exposed@x.se", start),
      }),
      event(cutoff + 5, {
        eventName: "Refused",
        errorCode: "AccessDenied",
        userIdentity: session("AWSReservedSSO_Admin_1", "a.exposed@x.se", start),
      }),
      event(cutoff + 6, {
        eventName: "GetCallerIdentity",
        userIdentity: session("AWSReservedSSO_Admin_1", "a.exposed@x.se", start),
      }),
      event(cutoff + 7, {
        eventName: "Runner",
        userIdentity: session("AWSReservedSSO_Admin_1", "runner", start),
      }),
      event(cutoff + 8, {
        eventName: "NewSession",
        userIdentity: session("cdk-x-deploy-role-1", "ci", cutoff + 1),
      }),
    ];
  });
  const ended = run(cutoff + 900, "check", "a.exposed@x.se");
  assert.deepEqual(lines(ended), ["ended, 4 roles revoked, 15 minutes after the cut-off"]);
  assert.equal(ended.status, 0);
});

test("check lists each call that still works, each permission set and role without the deny, and a deny on the runner", () => {
  run(start, "end", "a.exposed@x.se");
  disable();
  change((s) => {
    s.events = [
      event(cutoff + 1, {
        eventName: "CreateUser",
        userIdentity: session("AWSReservedSSO_Admin_1", "a.exposed@x.se", start),
      }),
      event(cutoff + 2, {
        eventName: "GetRoleCredentials",
        eventSource: "sso.amazonaws.com",
        userIdentity: { type: "IdentityCenterUser", onBehalfOf: { userId: "id-exposed" } },
      }),
      event(cutoff + 3, {
        eventName: "CreateRole",
        userIdentity: session("OrganizationAccountAccessRole", "x", cutoff - 60),
      }),
      event(cutoff + 4, {
        eventName: "PutObject",
        userIdentity: {
          ...session("cdk-x-deploy-role-1", "x", 0),
          sessionContext: { sessionIssuer: { userName: "cdk-x-deploy-role-1" }, attributes: {} },
        },
      }),
    ];
    s.sets.push({ arn: "arn:new", name: "Planted", inline: "", live: "" });
    s.roles["fidant-dns"].push({
      RoleName: "planted",
      Path: "/",
      AssumeRolePolicyDocument: trusts("*"),
    });
    s.sets[0].live = JSON.stringify({
      Statement: [
        { Effect: "Deny", Condition: { StringEquals: { "identitystore:userId": ["id-runner"] } } },
      ],
    });
  });
  const result = run(cutoff + 900, "check", "a.exposed@x.se");
  const sso = "AWSReservedSSO_Admin_0123456789abcdef: a.exposed@x.se allowed, runner explicitDeny";
  assert.deepEqual(
    lines(result).filter((l) => !l.startsWith("An error")),
    [
      "not denied in the permission set Planted",
      `fidant-mgmt ${sso}`,
      `fidant-poc ${sso}`,
      `fidant-dns ${sso}`,
      "not revoked fidant-dns planted",
      `live\t${iso(cutoff + 1)}\teu-north-1\tiam.amazonaws.com\tCreateUser\ta.exposed@x.se`,
      `live\t${iso(cutoff + 2)}\teu-north-1\tsso.amazonaws.com\tGetRoleCredentials\ta.exposed@x.se`,
      `live\t${iso(cutoff + 3)}\teu-north-1\tiam.amazonaws.com\tCreateRole\tOrganizationAccountAccessRole`,
      `live\t${iso(cutoff + 4)}\teu-north-1\tiam.amazonaws.com\tPutObject\tcdk-x-deploy-role-1`,
      "not ended",
    ],
  );
  assert.equal(result.status, 1);
});

test("read lists the writes, sign-ins and secret reads, counts the other reads, and names no account", () => {
  change((s) => {
    s.events = [
      event(start + 1, {
        eventName: "CreateUser",
        requestParameters: { userName: "planted" },
        userIdentity: session("AWSReservedSSO_Admin_1", "a.exposed@x.se", start),
      }),
      event(start + 2, {
        eventName: "GetSecretValue",
        readOnly: true,
        eventSource: "secretsmanager.amazonaws.com",
        requestParameters: { secretId: "arn:333333333333:RelayMaster" },
        userIdentity: session("AWSReservedSSO_Admin_1", "a.exposed@x.se", start),
      }),
      event(start + 3, {
        eventName: "ListRoles",
        readOnly: true,
        userIdentity: session("AWSReservedSSO_Admin_1", "a.exposed@x.se", start),
      }),
      event(start + 4, {
        eventName: "ListRoles",
        readOnly: true,
        userIdentity: session("OrganizationAccountAccessRole", "x", start),
      }),
      event(start + 5, {
        eventName: "CreateGroupMembership",
        eventSource: "identitystore.amazonaws.com",
        recipientAccountId: "111111111111",
        userIdentity: session("AWSReservedSSO_Admin_1", "runner", start),
      }),
      event(start + 6, {
        eventName: "UpdateStack",
        userIdentity: session("cdk-x-cfn-exec-role-1", "AWSCloudFormation", start),
      }),
      event(start + 7, {
        eventName: "AssumeRoleWithWebIdentity",
        readOnly: true,
        eventSource: "sts.amazonaws.com",
        requestParameters: { roleArn: "arn:aws:iam::333333333333:role/fidant-ci-deploy" },
        userIdentity: { type: "WebIdentityUser", userName: "repo:x" },
      }),
    ];
  });
  const result = run(start + 60, "read", "a.exposed@x.se", iso(start));
  assert.deepEqual(lines(result), [
    `${iso(start + 1)}\tPOC\teu-north-1\tiam.amazonaws.com\tCreateUser\ta.exposed@x.se\tplanted\tok`,
    `${iso(start + 2)}\tPOC\teu-north-1\tsecretsmanager.amazonaws.com\tGetSecretValue\ta.exposed@x.se\tarn:ACCOUNT:RelayMaster\tok`,
    `${iso(start + 5)}\tMGMT\teu-north-1\tidentitystore.amazonaws.com\tCreateGroupMembership\trunner\t-\tok`,
    `${iso(start + 7)}\tPOC\teu-north-1\tsts.amazonaws.com\tAssumeRoleWithWebIdentity\trepo:x\tarn:aws:iam::ACCOUNT:role/fidant-ci-deploy\tok`,
    "reads\tPOC\tiam.amazonaws.com\tListRoles\t2",
    `end of the trail since ${iso(start)}`,
  ]);
  assert.match(
    run(start, "read", "a.exposed@x.se", iso(start + 1)).stdout,
    /since: give a past time/,
  );
  assert.match(run(start, "read", "a.exposed@x.se", "yesterday").stdout, /since: give a past time/);
});

test("lift waits, and puts the permission set and the roles back as they were", () => {
  run(start, "end", "a.exposed@x.se", "everyone");
  assert.match(
    load().sets[0].live,
    new RegExp(`"DateLessThan":{"aws:TokenIssueTime":\\["${iso(cutoff)}"\\]}`),
  );
  run(start, "end", "second");
  assert.match(
    load().sets[0].live,
    /"identitystore:userId":\["id-exposed","id-second"\].*FidantDenyExposedOlder/,
  );
  disable();
  assert.match(
    run(cutoff + 87000, "lift", "a.exposed@x.se").stdout,
    /too early: run it again in 300 seconds\n$/,
  );
  assert.match(run(cutoff + 87300, "lift", "second").stdout, /second is not disabled\n$/);
  const first = run(cutoff + 87300, "lift", "a.exposed@x.se");
  assert.match(
    first.stdout,
    /another user is still denied, so the roles stay revoked: run lift for that user\n$/,
  );
  assert.match(load().sets[0].live, /"identitystore:userId":\["id-second"\]/);
  change((s) => {
    s.users[2].status = "DISABLED";
  });
  assert.deepEqual(lines(run(cutoff + 87300, "lift", "second")), [
    "lifted second in the permission set Admin, in 3 accounts",
    "lifted the roles in fidant-mgmt",
    "lifted the roles in fidant-poc",
    "lifted the roles in fidant-dns",
    "lifted",
  ]);
  const s = load();
  assert.deepEqual(JSON.parse(s.sets[0].live).Statement, [own]);
  assert.equal(
    s.roles["fidant-dns"].some((r: State) => r.policy),
    false,
  );
});
