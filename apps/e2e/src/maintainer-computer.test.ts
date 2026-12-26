import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  deploySubject,
  githubIssuer,
  releaseSubject,
  releaseWorkflow,
} from "../../infra/src/config.ts";

const script = fileURLToPath(
  new URL("../../../docs/runbooks/maintainer-computer.sh", import.meta.url),
);
const bin = mkdtempSync(join(tmpdir(), "maintainer-computer-"));
after(() => rmSync(bin, { recursive: true, force: true }));
const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), body);
  chmodSync(join(bin, name), 0o755);
};
stub("date", '#!/bin/sh\necho $((NOW + $(cat "$STATE.slow" 2>/dev/null || echo 0)))\n');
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
if (s.dead === called || s.dead === called + " " + at("--permission-set-arn")) { save(); process.exit(137); }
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
const attached = (x) => x.shut ? [{ PolicyArn: "arn:aws:iam::aws:policy/AWSDenyAll" }] : [];
const arnOf = (r) => "arn:aws:iam::" + s.accounts[profile] + ":role" + r.Path + r.RoleName;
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
  "iam list-roles": () => out({ Roles: s.sets.map((p) => ({ Arn: "arn:aws:iam::" + s.accounts[profile] + ":role/aws-reserved/sso.amazonaws.com/" + roleName(p) })) }),
  "iam get-account-authorization-details": () => out({ RoleDetailList: roles.map((r) => ({ RoleName: r.RoleName, Path: r.Path, Arn: arnOf(r), AssumeRolePolicyDocument: r.AssumeRolePolicyDocument, AttachedManagedPolicies: attached(r), RolePolicyList: [{ PolicyName: "default", PolicyDocument: {} }, ...(r.policy ? [{ PolicyName: "FidantRevokeOlderSessions", PolicyDocument: r.policy }] : [])] })) }),
  "iam put-role-policy": () => { if (!role) die("NoSuchEntity"); role.policy = JSON.parse(at("--policy-document")); if (s.slow) writeFileSync(process.env.STATE + ".slow", String(s.slow)); },
  "iam get-role-policy": () => role.policy ? out({ PolicyDocument: s.stale-- > 0 ? {} : role.policy }) : die("NoSuchEntity"),
  "iam delete-role-policy": () => { if (!s.sticky) delete role.policy; },
  "iam list-users": () => out({ Users: s.iamUsers[profile] ?? [] }),
  "iam list-attached-user-policies": () => out({ AttachedPolicies: attached(iamUser) }),
  "iam get-login-profile": () => iamUser.password ? out(iamUser.UserName) : die("NoSuchEntity"),
  "iam list-access-keys": () => out({ AccessKeyMetadata: iamUser.keys.map((Status) => ({ Status })) }),
  "iam simulate-principal-policy": () => { const r = roles.find((x) => x.Path === "/" && arnOf(x) === at("--policy-source-arn")); if (r) return out(argv.slice(argv.indexOf("--action-names") + 1, argv.indexOf("--query")).map((a) => (r.can ?? []).includes(a) ? "allowed" : "implicitDeny")); if (s.simulator) return out(s.simulator); const p = s.sets.find((x) => at("--policy-source-arn").endsWith(roleName(x))); out(denied(p.live[profile], Object.fromEntries(JSON.parse(at("--context-entries")).map((e) => [e.ContextKeyName, e.ContextKeyValues[0]]))) ? "explicitDeny" : "allowed"); },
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
const cutOffAt = (time: string) => ({
  Version: "2012-10-17",
  Statement: [
    {
      Effect: "Deny",
      Action: ["*"],
      Resource: ["*"],
      Condition: { DateLessThan: { "aws:TokenIssueTime": time } },
    },
  ],
});
const github = (account: string, sub: string, more = {}) => ({
  Statement: [
    {
      Effect: "Allow",
      Principal: { Federated: `arn:aws:iam::${account}:oidc-provider/${githubIssuer}` },
      Action: "sts:AssumeRoleWithWebIdentity",
      Condition: {
        StringEquals: {
          [`${githubIssuer}:aud`]: "sts.amazonaws.com",
          [`${githubIssuer}:sub`]: sub,
          ...more,
        },
      },
    },
  ],
});
const role = (RoleName: string, AssumeRolePolicyDocument: unknown, more = {}) => ({
  RoleName,
  Path: "/",
  AssumeRolePolicyDocument,
  ...more,
});
const deployRole = (account: string) => `cdk-hnb659fds-deploy-role-${account}-eu-north-1`;
const roles = (account: string) => [
  role("OrganizationAccountAccessRole", trusts({ AWS: "arn:aws:iam::111111111111:root" })),
  role(deployRole(account), trusts({ AWS: `arn:aws:iam::${account}:root` })),
  role(
    `cdk-hnb659fds-cfn-exec-role-${account}-eu-north-1`,
    trusts({ Service: "cloudformation.amazonaws.com" }),
    { can: ["iam:CreateUser"] },
  ),
  role("fidant-ci-deploy", github(account, deploySubject)),
  role("AWSReservedSSO_Admin_0123456789abcdef", trusts({ AWS: "x" }), {
    Path: "/aws-reserved/sso.amazonaws.com/",
  }),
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
    "fidant-poc": [
      ...roles("333333333333"),
      role(
        "fidant-release",
        github("333333333333", releaseSubject, {
          [`${githubIssuer}:job_workflow_ref`]: `${releaseWorkflow}@refs/heads/main`,
        }),
      ),
      role("task", trusts({ Service: "ecs-tasks.amazonaws.com" })),
    ],
  },
  iamUsers: { "fidant-poc": [{ UserName: "fidant-mail", keys: [] }] },
  services: ["sso.amazonaws.com"],
  events: [],
  provisioning: { Status: "SUCCEEDED" },
  logging: "True",
  conflicts: 0,
  stale: 0,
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
const clear =
  "no way in found among the IAM users, the roles and account access manager; nothing else was looked at";
const second = "other user: second, ENABLED";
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
      clear,
    ]);
    change((s) => {
      s.iamUsers = {
        "fidant-poc": [{ UserName: "fidant-mail", keys: ["Active"] }],
        "fidant-mgmt": [{ UserName: "planted", keys: [] }],
      };
      s.services.push("account-access.amazonaws.com");
      s.roles["fidant-mgmt"] = [
        role("fidant-release", github("111111111111", releaseSubject)),
        role("inside", trusts({ AWS: "111111111111" })),
      ];
      s.roles["fidant-dns"].push(
        role("outside", trusts({ AWS: "arn:aws:iam::999999999999:root" })),
        role("open", trusts("*")),
        role(
          "other-provider",
          trusts({ Federated: "arn:aws:iam::222222222222:oidc-provider/idp.example" }),
        ),
        role("anywhere", trusts({ Service: "rolesanywhere.amazonaws.com" })),
        role("function", trusts({ Service: "lambda.amazonaws.com" }), { can: ["sts:AssumeRole"] }),
      );
      s.roles["fidant-poc"][3].AssumeRolePolicyDocument = github(
        "333333333333",
        "repo:someone/else:environment:production",
      );
    });
    const result = await run(start, "who");
    assert.deepEqual(lines(result).slice(3), [
      "found fidant-mgmt user planted",
      "found fidant-mgmt role fidant-release, which trusts arn:aws:iam::ACCOUNT:oidc-provider/token.actions.githubusercontent.com",
      "found fidant-mgmt role inside, which trusts ACCOUNT",
      "found fidant-poc user fidant-mail",
      "found fidant-poc role fidant-ci-deploy, which trusts arn:aws:iam::ACCOUNT:oidc-provider/token.actions.githubusercontent.com",
      "found fidant-dns role outside, which trusts arn:aws:iam::ACCOUNT:root",
      "found fidant-dns role open, which trusts *",
      "found fidant-dns role other-provider, which trusts arn:aws:iam::ACCOUNT:oidc-provider/idp.example",
      "found fidant-dns role anywhere, which trusts rolesanywhere.amazonaws.com",
      "found fidant-dns role function, which can give access and which lambda.amazonaws.com uses",
      "found fidant-mgmt account access manager, which is on",
    ]);
    assert.equal(result.status, 1);
    change((s) => {
      s.services.pop();
      s.iamUsers["fidant-poc"][0] = { UserName: "fidant-mail", keys: ["Inactive"], password: true };
      s.iamUsers["fidant-mgmt"][0].shut = true;
      for (const r of [...s.roles["fidant-mgmt"], ...s.roles["fidant-dns"].slice(-5)]) {
        r.shut = true;
      }
      s.roles["fidant-poc"][3].AssumeRolePolicyDocument = github("333333333333", deploySubject);
    });
    assert.equal(lines(await run(start, "who")).at(-1), "found fidant-poc user fidant-mail");
    change((s) => {
      s.iamUsers["fidant-poc"][0].password = false;
    });
    assert.equal(lines(await run(start, "who")).at(-1), clear);
  });

  test("a role with one of our names but another trust, account or longer name is found, and end cuts it off like any role that isn't ours", async () => {
    const { run, change, load } = world();
    const name = deployRole("222222222222");
    const itself = trusts({ AWS: "arn:aws:iam::222222222222:root" });
    change((s) => {
      for (const r of s.roles["fidant-dns"].slice(0, 3)) {
        r.AssumeRolePolicyDocument.Statement.push(
          ...trusts({ AWS: "arn:aws:iam::999999999999:root" }).Statement,
        );
      }
      s.roles["fidant-dns"].push(
        role(`x${name}`, itself),
        role(`${name}x`, itself),
        role("anywhere", trusts({ Service: "rolesanywhere.amazonaws.com" })),
      );
      s.roles["fidant-mgmt"] = [
        role("OrganizationAccountAccessRole", trusts({ AWS: "arn:aws:iam::111111111111:root" })),
      ];
    });
    const found = lines(await run(start, "who"))
      .slice(3)
      .map((line) => line.split(", which trusts ")[0]);
    assert.deepEqual(
      found,
      [
        "mgmt role OrganizationAccountAccessRole",
        "dns role OrganizationAccountAccessRole",
        `dns role ${name}`,
        `dns role cdk-hnb659fds-cfn-exec-role-222222222222-eu-north-1`,
        `dns role x${name}`,
        `dns role ${name}x`,
        "dns role anywhere",
      ].map((x) => `found fidant-${x.replace("222222222222", "ACCOUNT")}`),
    );
    assert.deepEqual(lines(await run(start, "end", exposed)).slice(3, 6), [
      "revoked 1 roles in fidant-mgmt",
      "revoked 2 roles in fidant-poc",
      "revoked 6 roles in fidant-dns",
    ]);
    assert.deepEqual(load().roles["fidant-dns"].at(-1).policy, cutOffAt(iso(cutoff)));
  });

  test("who finds a service's role by each single right that can make a way in", async () => {
    const { run, change } = world();
    const rights = [
      "iam:CreateUser",
      "iam:CreateAccessKey",
      "iam:CreateLoginProfile",
      "iam:UpdateLoginProfile",
      "iam:PutUserPolicy",
      "iam:AttachUserPolicy",
      "iam:PutRolePolicy",
      "iam:AttachRolePolicy",
      "iam:CreatePolicyVersion",
      "iam:UpdateAssumeRolePolicy",
      "sts:AssumeRole",
      "sso:CreateAccountAssignment",
      "sso:PutInlinePolicyToPermissionSet",
      "identitystore:CreateUser",
      "identitystore:CreateGroupMembership",
    ];
    change((s) => {
      s.roles["fidant-mgmt"] = rights.map((right) =>
        role(right.replace(":", "-"), trusts({ Service: "lambda.amazonaws.com" }), {
          can: [right],
        }),
      );
    });
    assert.deepEqual(
      lines(await run(start, "who")).slice(3),
      rights.map(
        (right) =>
          `found fidant-mgmt role ${right.replace(":", "-")}, which can give access and which lambda.amazonaws.com uses`,
      ),
    );
  });

  test("end denies the user beside the permission set's own policy, removes their access and revokes the roles a sign-in can take", async () => {
    const { run, change, load, statements } = world();
    change((s) => {
      s.conflicts = 2;
      s.stale = 2;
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
        Sid: `FidantDenyExposedId${cutoff}`,
        Effect: "Deny",
        Action: "*",
        Resource: "*",
        Condition: { StringEquals: { "identitystore:userId": ["id-exposed"] } },
      },
      {
        Sid: `FidantDenyExposedName${cutoff}`,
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
      ["OrganizationAccountAccessRole", deployRole("333333333333")],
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
      /Admin went no further than fidant-dns, or it could shut you out: An error occurred \(AccessDenied\)[\s\S]*\nFAILED to deny in the permission set Admin\n/,
    );
    assert.match(result.stdout, /not done: run end again\n$/);
    assert.doesNotMatch(JSON.stringify(statements()), /Planted/);
  });

  test("end takes the simulator's yes to the runner only once it refuses the user being denied", async () => {
    const { run, change, load } = world();
    change((s) => {
      s.simulator = "allowed";
    });
    const result = await run(start, "end", exposed);
    assert.match(
      result.stdout,
      /Admin went no further than fidant-dns, or it could shut you out: the simulator doesn't refuse a\.exposed@fidant\.example in fidant-dns\nFAILED to deny in the permission set Admin\n/,
    );
    assert.equal(load().sets[0].live["fidant-mgmt"], undefined);
  });

  test("a user whose name a policy would read as a pattern is denied by the user ID alone, and loses every group", async () => {
    const { run, change, disable, load, statements } = world();
    const planted = "evil!*";
    change((s) => {
      s.users[2] = {
        id: "id-evil",
        name: planted,
        status: "ENABLED",
        groups: ["admins"],
        assignments: ["fidant-dns"],
      };
    });
    const result = await run(start, "end", planted);
    assert.deepEqual(lines(result).slice(0, 4), [
      `the policy can't hold the name ${planted}, so only the user ID denies it`,
      `denied ${planted} in the permission set Admin, in 3 accounts`,
      `removed ${planted} from the group admins`,
      `removed an assignment of ${planted}`,
    ]);
    assert.equal(result.status, 0);
    assert.deepEqual([load().users[2].groups, load().users[2].assignments], [[], []]);
    assert.deepEqual(
      statements().map((x: State) => x.Condition),
      [undefined, { StringEquals: { "identitystore:userId": ["id-evil"] } }],
    );
    disable(planted);
    assert.deepEqual(lines(await run(cutoff + 900, "check", planted)), [
      `other user: ${exposed}, ENABLED`,
      "ended, 4 roles revoked, 15 minutes after the cut-off",
    ]);
    change((s) => {
      s.users.pop();
    });
    assert.match(
      (await run(cutoff + 900, "end", planted, "gone")).stdout,
      /there is no user ID, so nothing was changed\n$/,
    );
  });

  test("a role that is cut off by name stays cut off and checked after its trust is put back", async () => {
    const { run, change, disable, load } = world();
    const task = (s: State) => s.roles["fidant-poc"].at(-1);
    await run(start, "end", exposed);
    disable(exposed);
    assert.match((await run(start, "cut", "fidant-prod", "task")).stdout, /^usage: /);
    assert.match(
      (await run(start, "cut", "fidant-poc", "typo")).stdout,
      /FAILED to revoke fidant-poc typo: run it again\n$/,
    );
    assert.deepEqual(lines(await run(start + 60, "cut", "fidant-poc", "task")), [
      `revoked fidant-poc task, cut-off ${iso(cutoff + 60)}`,
    ]);
    assert.deepEqual(lines(await run(cutoff + 900, "check", exposed)), [
      "not revoked fidant-poc task",
      second,
      "not ended",
    ]);
    assert.match(
      (await run(cutoff + 87300, "lift")).stdout,
      /too early: run it again in 60 seconds\n$/,
    );
    assert.ok(
      lines(await run(start + 120, "end", exposed)).includes("revoked 3 roles in fidant-poc"),
    );
    assert.equal(
      task(load()).policy.Statement[0].Condition.DateLessThan["aws:TokenIssueTime"],
      iso(cutoff + 120),
    );
    assert.deepEqual(lines(await run(cutoff + 1020, "check", exposed)), [
      second,
      "ended, 5 roles revoked, 15 minutes after the cut-off",
    ]);
    change((s) => {
      s.events = [
        event(cutoff + 200, { eventName: "CreateUser", userIdentity: session("task", "x", start) }),
      ];
    });
    assert.deepEqual(lines(await run(cutoff + 1020, "check", exposed)), [
      second,
      `live\t${iso(cutoff + 200)}\teu-north-1\tiam.amazonaws.com\tCreateUser\ttask`,
      "not ended",
    ]);
    assert.equal(
      lines(await run(cutoff + 1020, "read", iso(start)))[0],
      `${iso(cutoff + 200)}\tPOC\teu-north-1\tiam.amazonaws.com\tCreateUser\ttask\t-\tok`,
    );
  });

  test("a disabled user whose groups AWS doesn't list is ended once deleted, with gone and everyone together too", async () => {
    const { run, change, disable } = world();
    await run(start, "end", exposed);
    disable(exposed);
    change((s) => {
      s.dead = "identitystore list-group-memberships-for-member";
    });
    assert.match(
      (await run(start, "end", exposed, "everyone")).stdout,
      /\nFAILED to list the groups\n[\s\S]*\nnot done: run end again\n$/,
    );
    change((s) => {
      s.users.splice(1, 1);
    });
    assert.match((await run(start, "end", exposed, "everyone", "gone")).stdout, /^usage: /);
    assert.deepEqual(lines(await run(start, "end", exposed, "gone", "everyone")).slice(-3), [
      "cut off every older session of the permission set Admin",
      `you are cut off too: wait until ${iso(cutoff)}, then sign in again`,
      `done, cut-off ${iso(cutoff)}`,
    ]);
    change((s) => {
      s.issued = iso(cutoff + 60);
    });
    assert.deepEqual(lines(await run(cutoff + 900, "check", exposed)), [
      second,
      "ended, 4 roles revoked, 15 minutes after the cut-off",
    ]);
  });

  test("end doesn't print done when its calls took so long that the cut-off is near", async () => {
    const { run, change } = world();
    change((s) => {
      s.slow = 480;
    });
    assert.match(
      (await run(start, "end", exposed)).stdout,
      /\nFAILED to finish before the cut-off\nnot done: run end again\n$/,
    );
  });

  test("a planted deny with a time and a name far in the future is dropped, and moves neither the check nor the lift", async () => {
    const { run, change, disable, statements } = world();
    const plant = () =>
      change((s) => {
        const policy = JSON.parse(s.sets[0].inline);
        policy.Statement.push({
          Sid: "FidantDenyExposedOlder4000000000",
          Effect: "Deny",
          Action: "*",
          Resource: "*",
          Condition: { DateLessThan: { "aws:TokenIssueTime": [iso(4_000_000_000)] } },
        });
        s.sets[0].inline = JSON.stringify(policy);
      });
    await run(start, "end", exposed);
    disable(exposed);
    plant();
    assert.deepEqual(lines(await run(cutoff + 900, "check", exposed)), [
      "not denied in the permission set Admin",
      second,
      "not ended",
    ]);
    assert.equal((await run(start, "end", exposed)).status, 0);
    assert.deepEqual(
      statements().map((x: State) => x.Sid),
      ["Own", `FidantDenyExposedId${cutoff}`, `FidantDenyExposedName${cutoff}`],
    );
    plant();
    assert.equal(lines(await run(cutoff + 87300, "lift")).at(-1), "lifted");
    assert.deepEqual(statements(), [own]);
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
    change((s) => {
      s.provisioning = { Status: "SUCCEEDED" };
      s.stale = 1000;
    });
    assert.match(
      (await run(start, "end", exposed)).stdout,
      /\nits cut-off is still changed\nFAILED to revoke fidant-dns OrganizationAccountAccessRole\n[\s\S]*\nrevoked 0 roles in fidant-dns\nnot done: run end again\n$/,
    );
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
      second,
      "ended, 4 roles revoked, 15 minutes after the cut-off",
    ]);
    assert.equal((await run(cutoff + 1000, "end", exposed)).status, 0);
    assert.deepEqual(lines(await run(cutoff + 2500, "check", exposed)), [
      second,
      "ended, 4 roles revoked, 15 minutes after the cut-off",
    ]);
    change((s) => {
      const policy = JSON.parse(s.sets[0].live["fidant-mgmt"]);
      policy.Statement = policy.Statement.filter((x: State) => !/Older/.test(x.Sid));
      s.sets[0].live["fidant-mgmt"] = JSON.stringify(policy);
    });
    assert.deepEqual(lines(await run(cutoff + 2500, "check", exposed)), [
      "fidant-mgmt AWSReservedSSO_Admin_0123456789abcdef: an older session allowed",
      second,
      "not ended",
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
      second,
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
          userIdentity: session(deployRole("333333333333"), "ci", cutoff + 1),
        }),
      ];
    });
    const ended = await run(cutoff + 900, "check", exposed);
    assert.deepEqual(lines(ended), [
      second,
      "ended, 4 roles revoked, 15 minutes after the cut-off",
    ]);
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
    assert.deepEqual(lines(await run(cutoff + 900, "check", exposed)), [second, late, "not ended"]);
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
        ...(args[0] === "check" ? [second] : []),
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
      s.roles["fidant-dns"].push(role("planted", trusts({ AWS: "222222222222" })));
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
      second,
      "found fidant-dns user planted",
      "found fidant-dns role planted, which trusts ACCOUNT",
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
          eventName: "CreateBucket",
          userIdentity: {
            ...session("cdk-x-cfn-exec-role-1", "AWSCloudFormation", start),
            invokedBy: "cloudformation.amazonaws.com",
          },
        }),
        event(start + 6, {
          eventName: "CreateAccessKey",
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
          requestParameters: {
            policyName: "FidantRevokeOlderSessions",
            roleName: "x",
            policyDocument: JSON.stringify(cutOffAt(iso(start))),
          },
          userIdentity: session("AWSReservedSSO_Admin_1", "runner", start),
        }),
        event(start + 9, {
          eventName: "PutRolePolicy",
          requestParameters: {
            policyName: "FidantRevokeOlderSessions",
            roleName: "y",
            policyDocument: '{"Statement":[{"Effect":"Allow","Action":"*","Resource":"*"}]}',
          },
          userIdentity: session("AWSReservedSSO_Admin_1", "runner", start),
        }),
      ];
    });
    assert.deepEqual(lines(await run(start + 60, "read", iso(start))), [
      `${iso(start + 1)}\tPOC\teu-north-1\tiam.amazonaws.com\tCreateUser\t${exposed}\tplanted\tok`,
      `${iso(start + 2)}\tPOC\teu-north-1\tsecretsmanager.amazonaws.com\tGetSecretValue\t${exposed}\tarn:ACCOUNT:RelayMaster\tok`,
      `${iso(start + 5)}\tMGMT\teu-north-1\tidentitystore.amazonaws.com\tCreateGroupMembership\trunner\t-\tok`,
      `${iso(start + 6)}\tPOC\teu-north-1\tiam.amazonaws.com\tCreateAccessKey\tcdk-x-cfn-exec-role-1\t-\tok`,
      `${iso(start + 7)}\tPOC\teu-north-1\tsts.amazonaws.com\tAssumeRoleWithWebIdentity\trepo:x\tarn:aws:iam::ACCOUNT:role/fidant-ci-deploy\tok`,
      `${iso(start + 9)}\tPOC\teu-north-1\tiam.amazonaws.com\tPutRolePolicy\trunner\ty\tok`,
      "your cut-offs\tPOC\t1",
      "by stacks\tPOC\tcdk-x-cfn-exec-role-1\t1",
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

  test("lift counts from the newest deny, also when its end failed, and touches no cut-off that someone changed", async () => {
    const { run, change, disable, load } = world();
    await run(start, "end", exposed);
    disable(exposed, "second");
    change((s) => {
      s.dead = "iam put-role-policy";
    });
    assert.equal((await run(cutoff + 87200, "end", "second")).status, 1);
    change((s) => {
      s.dead = "";
    });
    assert.match(
      (await run(cutoff + 87300, "lift")).stdout,
      /too early: run it again in 87800 seconds\n$/,
    );
    change((s) => {
      s.roles["fidant-dns"][0].policy.Statement[0].Condition = {};
    });
    const before = JSON.stringify([load().sets, load().roles]);
    assert.match(
      (await run(cutoff + 87200 + 87900, "lift")).stdout,
      /someone changed the cut-off on fidant-dns OrganizationAccountAccessRole, so nothing was lifted: run end again\n$/,
    );
    assert.equal(JSON.stringify([load().sets, load().roles]), before);
    assert.match((await world().run(start, "lift")).stdout, /\nno cut-off: end has put no deny/);
  });

  test("lift doesn't print lifted while AWS still shows a cut-off, and finds none to lift once they are gone", async () => {
    const { run, change, disable } = world();
    await run(start, "end", exposed);
    disable(exposed);
    change((s) => {
      s.sticky = true;
    });
    assert.deepEqual(lines(await run(cutoff + 87300, "lift")), [
      "lifted the permission set Admin, in 3 accounts",
      "lifted the roles in fidant-mgmt",
      "",
      "could not see the roles in fidant-poc without a cut-off: run lift again",
    ]);
    change((s) => {
      for (const r of [...s.roles["fidant-dns"], ...s.roles["fidant-poc"]]) {
        delete r.policy;
      }
    });
    const again = await run(cutoff + 87300, "lift");
    assert.match(again.stdout, /\nno cut-off: end has put no deny, lift has taken them away/);
    assert.equal(again.status, 1);
  });

  test("a call to AWS that keeps failing never lets a mode look finished", async () => {
    const { run, change, disable } = world();
    change((s) => {
      s.sets.push({ arn: "arn:other", name: "Other", inline: "", live: {} });
    });
    const finished = /^(done|ended|lifted$|end of the trail|no way in)/m;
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
    await dead("iam get-account-authorization-details", start, "who");
    await dead("iam get-login-profile", start, "who");
    await dead("iam simulate-principal-policy", start, "who");
    await dead("identitystore list-group-memberships-for-member", start, "end", exposed);
    await dead("iam get-role-policy", start, "end", exposed);
    await dead("sso-admin describe-permission-set arn:other", start, "end", exposed);
    await run(start, "end", exposed);
    disable(exposed);
    await dead("sso-admin describe-permission-set arn:other", cutoff + 900, "check", exposed);
    await dead("sso-admin list-account-assignments-for-principal", cutoff + 900, "check", exposed);
    await dead("iam get-account-authorization-details", cutoff + 900, "check", exposed);
    await dead("logs filter-log-events", cutoff + 900, "check", exposed);
    await dead("logs filter-log-events", cutoff + 900, "read", iso(start));
    await dead("sso-admin describe-permission-set arn:other", cutoff + 87300, "lift");
    await dead("iam get-account-authorization-details", cutoff + 87300, "lift");
    await dead("iam delete-role-policy", cutoff + 87300, "lift");
  });
});
