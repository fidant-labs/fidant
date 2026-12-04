import assert from "node:assert/strict";
import { test } from "node:test";
import { App } from "aws-cdk-lib";
import { addStacks } from "./app.ts";
import { githubIssuer } from "./config.ts";

const dnsAccount = "222222222222";
const pocAccount = "333333333333";
const mgmtAccount = "444444444444";
const orgId = "o-abcdefghij";
const members = { FIDANT_DNS_ACCOUNT: dnsAccount, FIDANT_POC_ACCOUNT: pocAccount };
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

test("the policy refuses outside principals that aren't AWS services, GitHub subjects other than this repository's two environments, and every other web identity", () => {
  const sub = "token.actions.githubusercontent.com:sub";
  assert.deepEqual(perimeter(), {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "R1",
        Effect: "Deny",
        Principal: "*",
        Action: [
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
        ],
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
    ],
  });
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
  const content = perimeter({ FIDANT_ORG_ID: longest });
  assert.match(JSON.stringify(content), new RegExp(longest));
  assert.ok(JSON.stringify(content).length <= 5120);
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
