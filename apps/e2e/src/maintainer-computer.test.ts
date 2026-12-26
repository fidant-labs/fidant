import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../../../docs/runbooks/maintainer-computer.sh", import.meta.url),
);
const bin = mkdtempSync(join(tmpdir(), "maintainer-computer-"));
after(() => rmSync(bin, { recursive: true, force: true }));
const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), body);
  chmodSync(join(bin, name), 0o755);
};
stub("date", '#!/bin/sh\necho "$NOW"\n');
stub("sleep", "#!/bin/sh\n");
// Answers each call as the CLI would after its --query, keeps what the script changes, and refuses a caller whom a provisioned permission set denies.
stub(
  "aws",
  `#!${process.execPath}
const { readFileSync, writeFileSync } = require("node:fs");
const argv = process.argv.slice(2);
const at = (flag) => argv[argv.indexOf(flag) + 1];
const called = argv.slice(0, 2).join(" ");
const s = JSON.parse(readFileSync(process.env.STATE, "utf8"));
const save = () => writeFileSync(process.env.STATE, JSON.stringify(s));
const profile = at("--profile");
const out = (value) => console.log(typeof value === "string" ? value : JSON.stringify(value));
const die = (why) => { save(); console.error("An error occurred (" + why + ") for " + s.accounts[profile]); process.exit(254); };
s.calls.push(called);
if (!s.accounts[profile]) die("NoProfile");
if (s.kill === s.calls.length || s.dead === called) { save(); process.exit(137); }
const glob = (text, pattern) => new RegExp("^" + pattern.split("*").map((p) => p.replace(/[.+?^\${}()|[\\]\\\\]/g, "\\\\$&")).join(".*") + "$").test(text ?? "");
const list = (x) => [x].flat();
const denied = (policy, ctx) => (policy ? list(JSON.parse(policy).Statement) : []).some((x) => x.Effect === "Deny" && x.Action === "*" && Object.entries(x.Condition ?? {}).every(([op, keys]) => Object.entries(keys).every(([key, values]) => list(values).some((v) => op === "StringEquals" ? ctx[key] === v : op === "StringLike" ? glob(ctx[key], v) : ctx[key] < v))));
const roleName = (p) => "AWSReservedSSO_" + p.name + "_0123456789abcdef";
const caller = s.users.find((u) => u.name === s.me[profile]);
const signedIn = { "identitystore:userId": caller?.id, "aws:userid": "AROA:" + s.me[profile], "aws:TokenIssueTime": s.issued };
const user = s.users.find((u) => argv.join(" ").includes(u.id));
const set = s.sets.find((p) => p.arn === at("--permission-set-arn"));
const roles = s.roles[profile] ?? [];
const role = roles.find((r) => r.RoleName === at("--role-name"));
const iamUser = (s.iamUsers[profile] ?? []).find((u) => u.UserName === at("--user-name"));
const attached = (x) => out({ AttachedPolicies: x.shut ? [{ PolicyArn: "arn:aws:iam::aws:policy/AWSDenyAll" }] : [] });
const commands = {
  "sts get-caller-identity": () => s.me[profile] ? out(s.accounts[profile] + "\\tarn:aws:sts::" + s.accounts[profile] + ":assumed-role/" + roleName(s.sets[0]) + "/" + s.me[profile]) : die("Expired"),
  "organizations describe-organization": () => out(s.accounts["fidant-mgmt"]),
  "organizations list-aws-service-access-for-organization": () => out({ EnabledServicePrincipals: s.services.map((x) => ({ ServicePrincipal: x })) }),
  "sso-admin list-instances": () => out({ Instances: [{ InstanceArn: "arn:instance", IdentityStoreId: "d-1", OwnerAccountId: s.accounts["fidant-mgmt"] }] }),
  "identitystore list-users": () => out({ Users: s.users.map((u) => ({ UserId: u.id, UserName: u.name, UserStatus: u.status })) }),
  "identitystore list-group-memberships-for-member": () => out({ GroupMemberships: user.groups.map((g) => ({ MembershipId: "m-" + g + "-" + user.id, GroupId: g })) }),
  "identitystore describe-group": () => out(at("--group-id")),
  "identitystore delete-group-membership": () => { user.groups = user.groups.filter((g) => "m-" + g + "-" + user.id !== at("--membership-id")); },
  "sso-admin list-permission-sets": () => out({ PermissionSets: s.sets.map((p) => p.arn) }),
  "sso-admin describe-permission-set": () => out(set.name),
  "sso-admin get-inline-policy-for-permission-set": () => out({ InlinePolicy: set.inline }),
  "sso-admin put-inline-policy-to-permission-set": () => { if (s.conflicts-- > 0) die("ConflictException"); set.inline = at("--inline-policy"); },
  "sso-admin delete-inline-policy-from-permission-set": () => { set.inline = ""; },
  "sso-admin list-accounts-for-provisioned-permission-set": () => out({ AccountIds: Object.values(s.accounts) }),
  "sso-admin provision-permission-set": () => { for (const p of Object.keys(s.accounts)) if (at("--target-type") !== "AWS_ACCOUNT" || s.accounts[p] === at("--target-id")) set.live[p] = set.inline; out("r-1"); },
  "sso-admin describe-permission-set-provisioning-status": () => out({ PermissionSetProvisioningStatus: s.provisioning }),
  "sso-admin list-account-assignments-for-principal": () => out({ AccountAssignments: [...user.assignments.map((a) => ({ AccountId: s.accounts[a], PermissionSetArn: s.sets[0].arn, PrincipalId: user.id, PrincipalType: "USER" })), ...user.groups.map((g) => ({ AccountId: "1", PermissionSetArn: "x", PrincipalId: g, PrincipalType: "GROUP" }))] }),
  "sso-admin delete-account-assignment": () => { user.assignments = user.assignments.filter((a) => s.accounts[a] !== at("--target-id")); out("r-2"); },
  "sso-admin describe-account-assignment-deletion-status": () => out({ AccountAssignmentDeletionStatus: { Status: "SUCCEEDED" } }),
  "iam list-roles": () => out({ Roles: argv.includes("--path-prefix") ? s.sets.map((p) => ({ Arn: "arn:aws:iam::" + s.accounts[profile] + ":role/aws-reserved/sso.amazonaws.com/" + roleName(p) })) : roles }),
  "iam put-role-policy": () => { role.policy = JSON.parse(at("--policy-document")); },
  "iam get-role-policy": () => role.policy ? out({ PolicyDocument: role.policy }) : die("NoSuchEntity"),
  "iam list-role-policies": () => out({ PolicyNames: role.policy ? ["FidantRevokeOlderSessions"] : ["default"] }),
  "iam delete-role-policy": () => { delete role.policy; },
  "iam list-attached-role-policies": () => attached(role),
  "iam list-users": () => out({ Users: s.iamUsers[profile] ?? [] }),
  "iam list-attached-user-policies": () => attached(iamUser),
  "iam list-access-keys": () => out({ AccessKeyMetadata: iamUser.keys.map((Status) => ({ Status })) }),
  "iam simulate-principal-policy": () => { const p = s.sets.find((x) => at("--policy-source-arn").endsWith(roleName(x))); out(denied(p.live[profile], Object.fromEntries(JSON.parse(at("--context-entries")).map((e) => [e.ContextKeyName, e.ContextKeyValues[0]]))) ? "explicitDeny" : "allowed"); },
  "cloudformation describe-stacks": () => out("trail-group"),
  "cloudtrail get-trail-status": () => out(s.logging),
  "logs filter-log-events": () => {
    const terms = [...at("--filter-pattern").matchAll(/\\$\\.([\\w.]+) = "([^"]*)"/g)];
    if (at("--filter-pattern").length > 1024 || terms.length === 0) die("InvalidParameterException");
    const own = s.late ? [] : Object.values(s.accounts).map((a) => ({ eventID: "own-" + a, eventTime: new Date((process.env.NOW - 60) * 1000).toISOString(), recipientAccountId: a, eventSource: "sts.amazonaws.com", eventName: "GetCallerIdentity", readOnly: true, userIdentity: { principalId: "AROA:" + s.me[profile], sessionContext: { sessionIssuer: { userName: roleName(s.sets[0]) } } } }));
    out([...s.events, ...own].filter((e) => Date.parse(e.eventTime) >= Number(at("--start-time")) && terms.some(([, path, value]) => { const field = path.split(".").reduce((o, k) => o?.[k], e); return field !== undefined && glob(field, value); })).map((e) => JSON.stringify(e)));
  },
};
if (!commands[called]) die("Unknown " + called);
if (called !== "sts get-caller-identity" && denied(s.sets[0].live[profile], signedIn)) die("AccessDenied");
commands[called]();
save();
`,
);

const start = 1_800_000_000;
const cutoff = start + 600;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString().replace(".000", "");
const exposed = "a.exposed@fidant.example";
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
    AssumeRolePolicyDocument: trusts({
      Federated: `arn:aws:iam::${account}:oidc-provider/token.actions.githubusercontent.com`,
    }),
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
  issued: iso(start - 60),
  users: [
    { id: "id-runner", name: "runner", status: "ENABLED", groups: ["admins"], assignments: [] },
    {
      id: "id-exposed",
      name: exposed,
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
      live: {},
    },
  ],
  roles: {
    "fidant-mgmt": [],
    "fidant-dns": roles("222222222222"),
    "fidant-poc": roles("333333333333"),
  },
  iamUsers: { "fidant-poc": [{ UserName: "fidant-mail", keys: [] }] },
  services: ["sso.amazonaws.com"],
  events: [],
  provisioning: { Status: "SUCCEEDED" },
  logging: "True",
  conflicts: 0,
  calls: [],
});
let worlds = 0;
const world = () => {
  const stateFile = join(bin, `state-${++worlds}.json`);
  const save = (s: State) => writeFileSync(stateFile, JSON.stringify(s));
  save(fresh());
  const load = (): State => JSON.parse(readFileSync(stateFile, "utf8"));
  const change = (edit: (s: State) => void) => {
    const s = load();
    edit(s);
    save(s);
  };
  return {
    load,
    change,
    run: (now: number, ...args: string[]) =>
      new Promise<{ stdout: string; status: number }>((done) => {
        const env = {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          NOW: String(now),
          STATE: stateFile,
        };
        execFile("bash", [script, ...args], { env }, (error, stdout) =>
          done({ stdout, status: Number(error?.code ?? 0) }),
        );
      }),
    writes: () => load().calls.filter((c: string) => /^\S+ (put|delete|provision)-/.test(c)).length,
    disable: (...names: string[]) =>
      change((s) => {
        for (const u of s.users) {
          if (names.includes(u.name)) {
            u.status = "DISABLED";
          }
        }
      }),
    statements: () => JSON.parse(load().sets[0].live["fidant-mgmt"]).Statement,
  };
};
const lines = (result: { stdout: string }) => result.stdout.trimEnd().split("\n").slice(1);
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
describe("maintainer-computer.sh", { concurrency: 4 }, () => {
  test("it refuses the runner's own user, an unknown user, a user that is gone but isn't, and mixed profiles, and changes nothing", async () => {
    const { run, change, writes } = world();
    assert.match(
      (await run(start, "end", "runner")).stdout,
      /runner is your own user, so nothing was changed\n$/,
    );
    assert.match(
      (await run(start, "end", "nobody")).stdout,
      /found no user nobody, so nothing was changed; who lists them\n$/,
    );
    assert.match(
      (await run(start, "end", exposed, "gone")).stdout,
      /is still a user, so nothing was changed: leave out gone\n$/,
    );
    assert.match((await run(start, "end")).stdout, /^usage: /);
    assert.match((await run(start, "end", exposed, "all")).stdout, /^usage: /);
    change((s) => {
      s.me["fidant-dns"] = exposed;
    });
    const mixed = await run(start, "end", "second");
    assert.equal(mixed.stdout, "sign-in: the profiles sign in as different users\n");
    assert.equal(mixed.status, 1);
    assert.equal(writes(), 0);
  });

  test("an error from AWS keeps its reason and loses the account ID", async () => {
    const { run, change } = world();
    change((s) => {
      s.me["fidant-dns"] = "";
    });
    assert.equal(
      (await run(start, "who")).stdout,
      "An error occurred (Expired) for ACCOUNT\nsign-in: the profile fidant-dns has no session; run aws sso login --sso-session fidant\n",
    );
  });

  test("who lists the users and the ways in that end doesn't close, until each is barred", async () => {
    const { run, change } = world();
    assert.deepEqual(lines(await run(start, "who")), [
      "runner\tENABLED\tyou",
      `${exposed}\tENABLED`,
      "second\tENABLED",
      "no other way in found",
    ]);
    change((s) => {
      s.iamUsers = {
        "fidant-poc": [{ UserName: "fidant-mail", keys: ["Active"] }],
        "fidant-mgmt": [{ UserName: "planted", keys: [] }],
      };
      s.services.push("account-access.amazonaws.com");
      s.roles["fidant-dns"].push(
        {
          RoleName: "outside",
          Path: "/",
          AssumeRolePolicyDocument: trusts({ AWS: "arn:aws:iam::999999999999:root" }),
        },
        { RoleName: "open", Path: "/", AssumeRolePolicyDocument: trusts("*") },
        {
          RoleName: "other-provider",
          Path: "/",
          AssumeRolePolicyDocument: trusts({
            Federated: "arn:aws:iam::222222222222:oidc-provider/idp.example",
          }),
        },
      );
    });
    const result = await run(start, "who");
    assert.deepEqual(lines(result).slice(3), [
      "found fidant-mgmt user planted",
      "found fidant-poc user fidant-mail",
      "found fidant-dns role outside, which trusts arn:aws:iam::ACCOUNT:root",
      "found fidant-dns role open, which trusts *",
      "found fidant-dns role other-provider, which trusts arn:aws:iam::ACCOUNT:oidc-provider/idp.example",
      "found fidant-mgmt account access manager, which is on",
    ]);
    assert.equal(result.status, 1);
    change((s) => {
      s.services.pop();
      for (const u of [...s.iamUsers["fidant-poc"], ...s.iamUsers["fidant-mgmt"]]) {
        u.shut = true;
      }
      for (const r of s.roles["fidant-dns"].slice(-3)) {
        r.shut = true;
      }
    });
    assert.equal(lines(await run(start, "who")).at(-1), "no other way in found");
  });

  test("end denies the user beside the permission set's own policy, removes their access and revokes the roles a sign-in can take", async () => {
    const { run, change, load, statements } = world();
    change((s) => {
      s.conflicts = 2;
    });
    const result = await run(start, "end", exposed);
    assert.deepEqual(lines(result), [
      `denied ${exposed} in the permission set Admin, in 3 accounts`,
      `removed ${exposed} from the group admins`,
      `removed an assignment of ${exposed}`,
      "revoked 0 roles in fidant-mgmt",
      "revoked 2 roles in fidant-poc",
      "revoked 2 roles in fidant-dns",
      `done, cut-off ${iso(cutoff)}`,
    ]);
    assert.equal(result.status, 0);
    const s = load();
    assert.deepEqual(statements(), [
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
        Condition: { StringLike: { "aws:userid": [`*:${exposed}`] } },
      },
    ]);
    assert.deepEqual(s.users[1].groups, []);
    assert.deepEqual(s.users[1].assignments, []);
    assert.deepEqual(s.users[0].groups, ["admins"]);
    assert.deepEqual(
      s.roles["fidant-poc"].filter((r: State) => r.policy).map((r: State) => r.RoleName),
      ["OrganizationAccountAccessRole", "cdk-x-deploy-role-333333333333"],
    );
    assert.deepEqual(lines(await run(start + 60, "end", exposed)), [
      `denied ${exposed} in the permission set Admin, in 3 accounts`,
      "revoked 0 roles in fidant-mgmt",
      "revoked 2 roles in fidant-poc",
      "revoked 2 roles in fidant-dns",
      `done, cut-off ${iso(cutoff + 60)}`,
    ]);
  });

  test("end drops the runner from a deny that someone planted, and keeps a policy that would shut the runner out of the management account out of it", async () => {
    const { run, change, statements } = world();
    const deny = (key: string, operator: string, value: string) => ({
      Sid: key === "aws:userid" ? "FidantDenyExposedName" : "FidantDenyExposedId",
      Effect: "Deny",
      Action: "*",
      Resource: "*",
      Condition: { [operator]: { [key]: [value] } },
    });
    change((s) => {
      s.sets[0].inline = JSON.stringify({
        Statement: [
          deny("identitystore:userId", "StringEquals", "id-runner"),
          deny("aws:userid", "StringLike", "*:runner"),
        ],
      });
    });
    assert.equal((await run(start, "end", exposed)).status, 0);
    assert.doesNotMatch(JSON.stringify(statements()), /runner/);
    change((s) => {
      s.sets[0].inline = JSON.stringify({
        Statement: { ...deny("aws:userid", "StringLike", "*:run*"), Sid: "Planted" },
      });
    });
    const result = await run(start, "end", exposed);
    assert.match(
      result.stdout,
      /Admin would shut you out too, so it went no further than fidant-dns\nFAILED to deny in the permission set Admin\n/,
    );
    assert.match(result.stdout, /not done: run end again\n$/);
    assert.doesNotMatch(JSON.stringify(statements()), /Planted/);
  });

  test("end goes on past a failed step, says why it failed, and doesn't print done", async () => {
    const { run, change } = world();
    change((s) => {
      s.provisioning = { Status: "FAILED", FailureReason: "no such policy" };
    });
    const result = await run(start, "end", exposed);
    assert.match(
      result.stdout,
      /AWS says: FAILED no such policy\nFAILED to deny in the permission set Admin\n/,
    );
    assert.match(result.stdout, /revoked 2 roles in fidant-dns\nnot done: run end again\n$/);
    assert.equal(result.status, 1);
  });

  test("end everyone finishes the rest first, cuts off the runner last, and works again after a new sign-in", async () => {
    const { run, change, disable } = world();
    change((s) => {
      s.sets.push({ arn: "arn:other", name: "Other", inline: "", live: {} });
    });
    const result = await run(start, "end", exposed, "everyone");
    assert.deepEqual(lines(result).slice(-5), [
      "revoked 2 roles in fidant-dns",
      "cut off every older session of the permission set Other",
      "cut off every older session of the permission set Admin",
      `you are cut off too: wait until ${iso(cutoff)}, then sign in again`,
      `done, cut-off ${iso(cutoff)}`,
    ]);
    assert.equal(result.status, 0);
    assert.match(
      (await run(start + 60, "end", exposed)).stdout,
      /AWS refuses you in fidant-mgmt; follow "If AWS refuses you" in the runbook\n$/,
    );
    disable(exposed);
    change((s) => {
      s.issued = iso(cutoff + 60);
    });
    assert.deepEqual(lines(await run(cutoff + 900, "check", exposed)), [
      "ended, 4 roles revoked, 15 minutes after the cut-off",
    ]);
  });

  test("check prints ended only after the wait, with the user disabled and no live call", async () => {
    const { run, change, disable } = world();
    await run(start, "end", exposed);
    assert.match(
      (await run(cutoff + 800, "check", exposed)).stdout,
      /too early: run it again in 100 seconds\n$/,
    );
    assert.deepEqual(lines(await run(cutoff + 900, "check", exposed)), [
      `${exposed} is ENABLED, not DISABLED`,
      "not ended",
    ]);
    disable(exposed);
    const theirs = session("AWSReservedSSO_Admin_1", exposed, start);
    change((s) => {
      s.events = [
        event(cutoff - 1, { eventName: "Before", userIdentity: theirs }),
        event(cutoff + 5, {
          eventName: "Refused",
          errorCode: "AccessDenied",
          userIdentity: theirs,
        }),
        event(cutoff + 6, { eventName: "GetCallerIdentity", userIdentity: theirs }),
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
    const ended = await run(cutoff + 900, "check", exposed);
    assert.deepEqual(lines(ended), ["ended, 4 roles revoked, 15 minutes after the cut-off"]);
    assert.equal(ended.status, 0);
  });

  test("check and read don't pass on a trail that is off or shows none of the runner's own calls", async () => {
    const { run, change, disable } = world();
    await run(start, "end", exposed);
    disable(exposed);
    change((s) => {
      s.late = true;
    });
    const late =
      "trail late: it doesn't show your own calls of the last 30 minutes in all three accounts; run it again in 5 minutes";
    assert.deepEqual(lines(await run(cutoff + 900, "check", exposed)), [late, "not ended"]);
    assert.deepEqual(lines(await run(cutoff + 900, "read", iso(start))), [late]);
    change((s) => {
      s.logging = "False";
    });
    for (const args of [
      ["check", exposed],
      ["read", iso(start)],
    ]) {
      const result = await run(cutoff + 900, ...args);
      assert.deepEqual(lines(result), [
        "the trail fidant-watch is off, which is a finding: turn it on",
      ]);
      assert.equal(result.status, 1);
    }
  });

  test("check lists each call that still works, each permission set and role without the deny, and each other way in", async () => {
    const { run, change, disable } = world();
    await run(start, "end", exposed);
    disable(exposed);
    change((s) => {
      s.events = [
        event(cutoff + 1, {
          eventName: "CreateUser",
          userIdentity: session("AWSReservedSSO_Admin_1", exposed, start),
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
        event(cutoff + 5, {
          eventName: "OldName",
          userIdentity: session("AWSReservedSSO_Admin_1", "before-rename", start),
        }),
        event(cutoff + 6, {
          eventName: "RunInstances",
          userIdentity: { type: "IAMUser", userName: "planted", principalId: "AIDAX" },
        }),
        event(cutoff + 7, { eventName: "Chained", userIdentity: session("planted", "x", start) }),
      ];
      s.sets.push({ arn: "arn:new", name: "Planted", inline: "", live: {} });
      s.iamUsers["fidant-dns"] = [{ UserName: "planted", keys: ["Active"] }];
      s.roles["fidant-dns"].push({
        RoleName: "planted",
        Path: "/",
        AssumeRolePolicyDocument: trusts({ AWS: "222222222222" }),
      });
    });
    const result = await run(cutoff + 900, "check", exposed);
    const planted = "AWSReservedSSO_Planted_0123456789abcdef";
    assert.deepEqual(lines(result), [
      "not denied in the permission set Planted",
      ...["mgmt", "poc", "dns"].flatMap((p) => [
        `fidant-${p} ${planted}: user ID id-exposed allowed`,
        `fidant-${p} ${planted}: ${exposed} allowed`,
      ]),
      "not revoked fidant-dns planted",
      "found fidant-dns user planted",
      `live\t${iso(cutoff + 1)}\teu-north-1\tiam.amazonaws.com\tCreateUser\t${exposed}`,
      `live\t${iso(cutoff + 2)}\teu-north-1\tsso.amazonaws.com\tGetRoleCredentials\t${exposed}`,
      `live\t${iso(cutoff + 3)}\teu-north-1\tiam.amazonaws.com\tCreateRole\tOrganizationAccountAccessRole`,
      `live\t${iso(cutoff + 4)}\teu-north-1\tiam.amazonaws.com\tPutObject\tcdk-x-deploy-role-1`,
      `live\t${iso(cutoff + 5)}\teu-north-1\tiam.amazonaws.com\tOldName\tbefore-rename`,
      `live\t${iso(cutoff + 6)}\teu-north-1\tiam.amazonaws.com\tRunInstances\tIAMUser planted`,
      `live\t${iso(cutoff + 7)}\teu-north-1\tiam.amazonaws.com\tChained\tplanted`,
      "not ended",
    ]);
    assert.equal(result.status, 1);
  });

  test("a second user and a name that is gone are denied in every permission set, and check covers all of them", async () => {
    const { run, disable, statements } = world();
    await run(start, "end", exposed);
    disable(exposed);
    assert.equal((await run(start + 1, "end", "second")).status, 0);
    assert.equal((await run(start + 2, "end", "before-rename", "gone")).status, 0);
    assert.match(
      JSON.stringify(statements()),
      /"identitystore:userId":\["id-exposed","id-second"\].*\["\*:a\.exposed@fidant\.example","\*:before-rename","\*:second"\]/,
    );
    assert.deepEqual(lines(await run(cutoff + 902, "check", exposed)), [
      "second is ENABLED, not DISABLED",
      "not ended",
    ]);
    disable("second");
    assert.match(
      (await run(cutoff + 902, "check", "before-rename")).stdout,
      /\nended, 4 roles revoked/,
    );
    assert.match(
      (await run(cutoff + 902, "check", "typo")).stdout,
      /found no user typo, and no deny on that name; who lists the users\n$/,
    );
  });

  test("read lists the writes, sign-ins and secret reads, counts the other reads, and names no account", async () => {
    const { run, change } = world();
    change((s) => {
      const theirs = session("AWSReservedSSO_Admin_1", exposed, start);
      s.events = [
        event(start + 1, {
          eventName: "CreateUser",
          requestParameters: { userName: "planted" },
          userIdentity: theirs,
        }),
        event(start + 2, {
          eventName: "GetSecretValue",
          readOnly: true,
          eventSource: "secretsmanager.amazonaws.com",
          requestParameters: { secretId: "arn:333333333333:RelayMaster" },
          userIdentity: theirs,
        }),
        event(start + 3, { eventName: "ListRoles", readOnly: true, userIdentity: theirs }),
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
        event(start + 8, {
          eventName: "PutRolePolicy",
          requestParameters: { policyName: "FidantRevokeOlderSessions", roleName: "x" },
          userIdentity: session("AWSReservedSSO_Admin_1", "runner", start),
        }),
      ];
    });
    assert.deepEqual(lines(await run(start + 60, "read", iso(start))), [
      `${iso(start + 1)}\tPOC\teu-north-1\tiam.amazonaws.com\tCreateUser\t${exposed}\tplanted\tok`,
      `${iso(start + 2)}\tPOC\teu-north-1\tsecretsmanager.amazonaws.com\tGetSecretValue\t${exposed}\tarn:ACCOUNT:RelayMaster\tok`,
      `${iso(start + 5)}\tMGMT\teu-north-1\tidentitystore.amazonaws.com\tCreateGroupMembership\trunner\t-\tok`,
      `${iso(start + 7)}\tPOC\teu-north-1\tsts.amazonaws.com\tAssumeRoleWithWebIdentity\trepo:x\tarn:aws:iam::ACCOUNT:role/fidant-ci-deploy\tok`,
      "your cut-offs\tPOC\t1",
      "reads\tPOC\tiam.amazonaws.com\tListRoles\t2",
      `end of the trail since ${iso(start)}`,
    ]);
    assert.match((await run(start, "read", iso(start + 1))).stdout, /since: give a past time/);
    assert.match((await run(start, "read", "yesterday")).stdout, /since: give a past time/);
  });

  test("lift waits, needs every denied user disabled or gone, and puts back a permission set that had no policy and every role", async () => {
    const { run, change, load } = world();
    change((s) => {
      s.sets[0].inline = "";
    });
    await run(start, "end", exposed, "everyone");
    change((s) => {
      s.issued = iso(cutoff + 60);
      s.roles["fidant-poc"][1].AssumeRolePolicyDocument = trusts({ Service: "x" });
      s.users.pop();
    });
    assert.match(
      (await run(cutoff + 87000, "lift")).stdout,
      /too early: run it again in 300 seconds\n$/,
    );
    assert.deepEqual(lines(await run(cutoff + 87300, "lift")), [
      `${exposed} is ENABLED, not DISABLED`,
      "not lifted",
    ]);
    change((s) => {
      s.users.pop();
    });
    assert.deepEqual(lines(await run(cutoff + 87300, "lift")), [
      "lifted the permission set Admin, in 3 accounts",
      "lifted the roles in fidant-mgmt",
      "lifted the roles in fidant-poc",
      "lifted the roles in fidant-dns",
      "lifted",
    ]);
    const s = load();
    assert.deepEqual([s.sets[0].inline, s.sets[0].live["fidant-mgmt"]], ["", ""]);
    assert.deepEqual(
      [...s.roles["fidant-dns"], ...s.roles["fidant-poc"]].filter((r: State) => r.policy),
      [],
    );
  });

  test("a call to AWS that keeps failing never lets a mode look finished", async () => {
    const { run, change, disable } = world();
    const finished = /^(done|ended|lifted$|end of the trail|no other way in)/m;
    const dead = async (called: string, now: number, ...args: string[]) => {
      change((s) => {
        s.dead = called;
      });
      const result = await run(now, ...args);
      assert.doesNotMatch(result.stdout, finished, `${args[0]} without ${called}`);
      assert.notEqual(result.status, 0, `${args[0]} without ${called}`);
      change((s) => {
        s.dead = "";
      });
    };
    await dead("iam list-roles", start, "who");
    await dead("identitystore list-group-memberships-for-member", start, "end", exposed);
    await dead("iam get-role-policy", start, "end", exposed);
    await run(start, "end", exposed);
    disable(exposed);
    await dead("sso-admin list-account-assignments-for-principal", cutoff + 900, "check", exposed);
    await dead("iam get-role-policy", cutoff + 900, "check", exposed);
    await dead("logs filter-log-events", cutoff + 900, "check", exposed);
    await dead("logs filter-log-events", cutoff + 900, "read", iso(start));
    await dead("iam list-role-policies", cutoff + 87300, "lift");
  });
});
