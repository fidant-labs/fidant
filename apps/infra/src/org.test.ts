import assert from "node:assert/strict";
import { test } from "node:test";
import { App, Stack } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import { addStacks } from "./app.ts";
import { githubIssuer, relayOutput, relays } from "./config.ts";

const dnsAccount = "222222222222";
const pocAccount = "333333333333";
const mgmtAccount = "444444444444";
const orgId = "o-abcdefghij";
const members = {
  FIDANT_DNS_ACCOUNT: dnsAccount,
  FIDANT_POC_ACCOUNT: pocAccount,
  FIDANT_RELAY_OUTPUTS: JSON.stringify(
    Object.fromEntries(relays.map(({ id }) => [relayOutput(id), "13.53.0.1"])),
  ),
};
const mgmt = { FIDANT_MGMT_ACCOUNT: mgmtAccount, FIDANT_ORG_ID: orgId };

function synth(env: Record<string, string>) {
  const app = new App();
  addStacks(app, env);
  return app.synth();
}

function orgStack(env: Record<string, string> = {}) {
  return synth({ CDK_DEFAULT_ACCOUNT: mgmtAccount, ...members, ...mgmt, ...env }).getStackByName(
    "FidantOrg",
  );
}

function perimeter(env: Record<string, string> = {}) {
  const [policy] = Object.values(orgStack(env).template.Resources) as {
    Properties: {
      Content: { Statement: { Condition: Record<string, Record<string, unknown>> }[] };
    };
  }[];
  return policy?.Properties.Content;
}

test("FidantOrg and FidantWatch are the management account's only stacks, in eu-north-1, and join only with both values set", () => {
  const assembly = synth({ CDK_DEFAULT_ACCOUNT: mgmtAccount, ...members, ...mgmt });
  assert.deepEqual(
    assembly.stacks.map((stack) => [
      stack.stackName,
      stack.environment.account,
      stack.environment.region,
    ]),
    [
      ["FidantOrg", mgmtAccount, "eu-north-1"],
      ["FidantWatch", mgmtAccount, "eu-north-1"],
    ],
  );
  for (const unset of ["FIDANT_MGMT_ACCOUNT", "FIDANT_ORG_ID"]) {
    assert.throws(
      () => synth({ CDK_DEFAULT_ACCOUNT: mgmtAccount, ...members, ...mgmt, [unset]: "" }),
      /nor FIDANT_MGMT_ACCOUNT with FIDANT_ORG_ID set/,
      unset,
    );
  }
});

test("the member accounts synthesize the same stacks and templates with or without the management values", () => {
  for (const account of [dnsAccount, pocAccount]) {
    const without = synth({ CDK_DEFAULT_ACCOUNT: account, ...members });
    const withMgmt = synth({ CDK_DEFAULT_ACCOUNT: account, ...members, ...mgmt });
    const named = (stacks: typeof without.stacks) =>
      stacks.map((stack) => [stack.stackName, stack.template]);
    assert.ok(without.stacks.length > 0, account);
    assert.ok(
      !without.stacks.some((stack) => ["FidantOrg", "FidantWatch"].includes(stack.stackName)),
      account,
    );
    assert.deepEqual(named(withMgmt.stacks), named(without.stacks), account);
  }
});

test("a role added to FidantOrg or FidantWatch gets no permissions boundary, which the management account doesn't have", () => {
  const app = new App();
  addStacks(app, { CDK_DEFAULT_ACCOUNT: mgmtAccount, ...members, ...mgmt });
  const stacks = app.node.children.filter((child) => child instanceof Stack);
  for (const stack of stacks) {
    new iam.Role(stack, "Probe", { assumedBy: new iam.AccountRootPrincipal() });
  }
  const assembly = app.synth();
  assert.deepEqual(
    stacks.map((stack) => {
      const resources = assembly.getStackByName(stack.stackName).template.Resources as Record<
        string,
        { Properties: { PermissionsBoundary?: unknown } }
      >;
      const [probe] = Object.entries(resources).filter(([id]) => id.startsWith("Probe"));
      assert.ok(probe, stack.stackName);
      return [stack.stackName, probe[1].Properties.PermissionsBoundary];
    }),
    [
      ["FidantOrg", undefined],
      ["FidantWatch", undefined],
    ],
  );
});

test("FidantOrg needs no bootstrap: it deploys with the CLI's sign-in, names no bootstrap version and has no assets", () => {
  const stack = orgStack();
  assert.equal(stack.assumeRoleArn, undefined);
  assert.equal(stack.cloudFormationExecutionRoleArn, undefined);
  assert.equal(stack.requiresBootstrapStackVersion, undefined);
  assert.deepEqual(stack.assets, []);
  assert.deepEqual(Object.keys(stack.template), ["Resources"]);
  assert.ok(JSON.stringify(stack.template).length < 50 * 1024);
});

test("FidantOrg holds only the resource control policy fidant-identity-perimeter, attached to fidant-dns and fidant-poc only", () => {
  const resources = Object.values(orgStack().template.Resources) as {
    Type: string;
    Properties: Record<string, unknown>;
  }[];
  assert.deepEqual(
    resources.map(({ Type, Properties: { Content, ...rest } }) => [Type, rest, typeof Content]),
    [
      [
        "AWS::Organizations::Policy",
        {
          Name: "fidant-identity-perimeter",
          Type: "RESOURCE_CONTROL_POLICY",
          TargetIds: [dnsAccount, pocAccount],
        },
        "object",
      ],
    ],
  );
});

test("the policy refuses outside principals that aren't AWS services, GitHub subjects other than this repository's two environments, every other web identity, and AWS services acting for an outside account", () => {
  const sub = "token.actions.githubusercontent.com:sub";
  const actions = [
    "sts:AssumeRole",
    "sts:DecodeAuthorizationMessage",
    "sts:GetAccessKeyInfo",
    "sts:GetFederationToken",
    "sts:GetServiceBearerToken",
    "sts:GetSessionToken",
    "sts:SetContext",
    "s3:*",
    "kms:*",
    "secretsmanager:*",
    "ecr:*",
  ];
  assert.deepEqual(perimeter(), {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "R1",
        Effect: "Deny",
        Principal: "*",
        Action: actions,
        Resource: "*",
        Condition: {
          StringNotEqualsIfExists: { "aws:PrincipalOrgID": orgId },
          BoolIfExists: { "aws:PrincipalIsAWSService": "false" },
        },
      },
      {
        Sid: "R2",
        Effect: "Deny",
        Principal: "*",
        Action: "sts:AssumeRoleWithWebIdentity",
        Resource: "*",
        Condition: {
          StringNotEquals: {
            [sub]: [
              "repo:fidant-labs@360211033/fidant@1468787132:environment:production",
              "repo:fidant-labs@360211033/fidant@1468787132:environment:app",
            ],
          },
          Null: { [sub]: "false" },
        },
      },
      {
        Sid: "R3",
        Effect: "Deny",
        Principal: "*",
        Action: "sts:AssumeRoleWithWebIdentity",
        Resource: "*",
        Condition: { Null: { [sub]: "true" } },
      },
      {
        Sid: "R4",
        Effect: "Deny",
        Principal: "*",
        Action: actions,
        Resource: "*",
        Condition: {
          StringNotEqualsIfExists: { "aws:SourceOrgID": orgId },
          Null: { "aws:SourceAccount": "false" },
          Bool: { "aws:PrincipalIsAWSService": "true" },
        },
      },
      {
        Sid: "R5",
        Effect: "Deny",
        Principal: "*",
        Action: "s3:*",
        Resource: "*",
        Condition: {
          Bool: { "aws:PrincipalIsAWSService": "true" },
          ArnLike: { "aws:SourceArn": "arn:aws:cloudfront::*:distribution/*" },
          ArnNotLike: {
            "aws:SourceArn": [
              `arn:aws:cloudfront::${dnsAccount}:distribution/*`,
              `arn:aws:cloudfront::${pocAccount}:distribution/*`,
            ],
          },
        },
      },
    ],
  });
});

test("R5 lets CloudFront read a bucket for every distribution that a member stack's bucket policy lets in", () => {
  const condition = perimeter()?.Statement[4]?.Condition ?? {};
  const glob = (pattern: unknown) =>
    new RegExp(
      `^${String(pattern)
        .replace(/[^*\w]/g, "\\$&")
        .replaceAll("*", ".*")}$`,
    );
  const distribution = glob(condition.ArnLike?.["aws:SourceArn"]);
  const own = (arn: string) =>
    [condition.ArnNotLike?.["aws:SourceArn"]].flat().some((pattern) => glob(pattern).test(arn));
  const arns: string[] = [];
  for (const account of [dnsAccount, pocAccount]) {
    const pseudo: Record<string, string> = { "AWS::Partition": "aws", "AWS::AccountId": account };
    const resolve = (value: unknown): string => {
      const join = (value as { "Fn::Join"?: [string, unknown[]] })["Fn::Join"];
      const ref = (value as { Ref?: string }).Ref;
      return typeof value === "string"
        ? value
        : join
          ? join[1].map(resolve).join(join[0])
          : (pseudo[ref ?? ""] ?? JSON.stringify(value));
    };
    const walk = (value: unknown): void => {
      if (value && typeof value === "object") {
        const node = value as Record<string, unknown>;
        const service = (node.Principal as { Service?: unknown } | undefined)?.Service;
        if (
          node.Effect === "Allow" &&
          [service].flat().some((s) => s === "cloudfront.amazonaws.com")
        ) {
          for (const keys of Object.values((node.Condition ?? {}) as Record<string, object>)) {
            for (const [key, arn] of Object.entries(keys)) {
              if (key.toLowerCase() === "aws:sourcearn") {
                arns.push(...[arn].flat().map(resolve));
              }
            }
          }
        }
        Object.values(node).forEach(walk);
      }
    };
    for (const stack of synth({ CDK_DEFAULT_ACCOUNT: account, ...members }).stacks) {
      walk(stack.template);
    }
  }
  assert.ok(arns.length > 0);
  for (const arn of arns) {
    assert.ok(distribution.test(arn) && own(arn), arn);
  }
  const other = "arn:aws:cloudfront::999999999999:distribution/EOTHER";
  assert.ok(distribution.test(other) && !own(other));
});

test("R2 lets in exactly the GitHub subjects that the member accounts' roles trust", () => {
  const key = `${githubIssuer}:sub`;
  const trusted = new Set<string>();
  const walk = (value: unknown): void => {
    if (value && typeof value === "object") {
      for (const [name, inner] of Object.entries(value)) {
        if (name === key) {
          for (const subject of [inner].flat()) {
            trusted.add(String(subject));
          }
        } else {
          walk(inner);
        }
      }
    }
  };
  for (const account of [dnsAccount, pocAccount]) {
    for (const stack of synth({ CDK_DEFAULT_ACCOUNT: account, ...members }).stacks) {
      walk(stack.template);
    }
  }
  const allowed = perimeter()?.Statement[1]?.Condition.StringNotEquals?.[key];
  assert.deepEqual([...trusted].sort(), [allowed].flat().map(String).sort());
});

test("the policy stays within the 5,120 characters an RCP may hold, with the longest organization ID", () => {
  const longest = `o-${"a".repeat(32)}`;
  const content = JSON.stringify(perimeter({ FIDANT_ORG_ID: longest }));
  assert.equal(content.split(longest).length - 1, 2);
  assert.ok(content.length <= 5120, String(content.length));
});

test("an organization ID of the wrong form stops the synth", () => {
  for (const wrong of ["o-short", "O-ABCDEFGHIJ", "abcdefghijkl", "o-abcdefghij "]) {
    assert.throws(
      () => orgStack({ FIDANT_ORG_ID: wrong }),
      /FIDANT_ORG_ID is not an organization ID/,
      wrong,
    );
  }
});

test("the member stacks let web identities in only through GitHub's provider, and AWS principals only from the member accounts", () => {
  const found: string[] = [];
  const seen: Record<string, { principals: number; github: number }> = {};
  for (const account of [dnsAccount, pocAccount]) {
    const count = { principals: 0, github: 0 };
    seen[account] = count;
    for (const stack of synth({ CDK_DEFAULT_ACCOUNT: account, ...members }).stacks) {
      const resources = stack.template.Resources as Record<
        string,
        { Type: string; Properties?: Record<string, unknown> }
      >;
      const github = (value: unknown) => {
        const ref = (value as { Ref?: string }).Ref;
        const provider = ref === undefined ? undefined : resources[ref];
        return (
          provider?.Type === "AWS::IAM::OIDCProvider" &&
          provider.Properties?.Url === `https://${githubIssuer}`
        );
      };
      const member = (value: unknown) => {
        const text = JSON.stringify(value);
        const ids = text.match(/\d{12}/g) ?? [];
        const own = text.includes('{"Ref":"AWS::AccountId"}');
        return (ids.length > 0 || own) && ids.every((id) => id === dnsAccount || id === pocAccount);
      };
      const service = (value: unknown) =>
        typeof value === "string" && value.endsWith(".amazonaws.com");
      const check = (principal: unknown, where: string) => {
        const kinds =
          typeof principal === "string" ? { Service: principal } : (principal as object);
        for (const [kind, values] of Object.entries(kinds)) {
          const ok = { Service: service, Federated: github, AWS: member }[kind] ?? (() => false);
          for (const value of [values].flat()) {
            count.principals += 1;
            if (!ok(value)) {
              found.push(`${stack.stackName} ${where} ${kind} ${JSON.stringify(value)}`);
            } else if (kind === "Federated") {
              count.github += 1;
            }
          }
        }
      };
      const walk = (value: unknown, where: string): void => {
        if (value && typeof value === "object") {
          const node = value as Record<string, unknown>;
          if ("Principal" in node && node.Effect !== "Deny") {
            check(node.Principal, where);
          }
          if ("NotPrincipal" in node && node.Effect !== "Deny") {
            found.push(`${stack.stackName} ${where} NotPrincipal`);
          }
          for (const [key, inner] of Object.entries(node)) {
            walk(inner, `${where}.${key}`);
          }
        }
      };
      walk(resources, "Resources");
    }
  }
  assert.deepEqual(found, []);
  for (const [account, { principals, github }] of Object.entries(seen)) {
    assert.ok(
      principals > 0 && github > 0,
      `${account}: ${principals} principals, ${github} GitHub`,
    );
  }
});
