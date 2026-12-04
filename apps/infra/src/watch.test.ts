import assert from "node:assert/strict";
import { test } from "node:test";
import { App } from "aws-cdk-lib";
import { addStacks } from "./app.ts";

const mgmtAccount = "444444444444";
const orgId = "o-abcdefghij";

type Resource = { Type: string; Properties: Record<string, unknown> };

function watchStack() {
  const app = new App();
  addStacks(app, {
    CDK_DEFAULT_ACCOUNT: mgmtAccount,
    FIDANT_DNS_ACCOUNT: "222222222222",
    FIDANT_POC_ACCOUNT: "333333333333",
    FIDANT_MGMT_ACCOUNT: mgmtAccount,
    FIDANT_ORG_ID: orgId,
  });
  return app.synth().getStackByName("FidantWatch");
}

function resources(type: string) {
  return (Object.values(watchStack().template.Resources) as Resource[]).filter(
    (resource) => resource.Type === type,
  );
}

test("FidantWatch needs no bootstrap: it deploys with the CLI's sign-in, names no bootstrap version and has no assets", () => {
  const stack = watchStack();
  assert.equal(stack.assumeRoleArn, undefined);
  assert.equal(stack.cloudFormationExecutionRoleArn, undefined);
  assert.equal(stack.requiresBootstrapStackVersion, undefined);
  assert.deepEqual(stack.assets, []);
  assert.ok(JSON.stringify(stack.template).length < 50 * 1024);
});

test("FidantWatch's trail logs every read and write management event of the organization, in every Region, to its bucket and log group", () => {
  const [trail, ...others] = resources("AWS::CloudTrail::Trail");
  assert.equal(others.length, 0);
  const { CloudWatchLogsLogGroupArn, CloudWatchLogsRoleArn, S3BucketName, ...rest } =
    trail?.Properties ?? {};
  assert.deepEqual(rest, {
    TrailName: "fidant-watch",
    IsOrganizationTrail: true,
    IsMultiRegionTrail: true,
    IncludeGlobalServiceEvents: true,
    IsLogging: true,
    EnableLogFileValidation: true,
    EventSelectors: [{ IncludeManagementEvents: true, ReadWriteType: "All" }],
  });
  assert.ok(CloudWatchLogsLogGroupArn && CloudWatchLogsRoleArn && S3BucketName);
});

test("the trail's bucket is private and deletes each object after 90 days, and its log group keeps events 90 days", () => {
  const [bucket] = resources("AWS::S3::Bucket");
  assert.deepEqual(bucket?.Properties, {
    LifecycleConfiguration: { Rules: [{ ExpirationInDays: 90, Status: "Enabled" }] },
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
  });
  const policy = resources("AWS::S3::BucketPolicy")[0]?.Properties.PolicyDocument as
    | { Statement: { Condition?: unknown }[] }
    | undefined;
  assert.deepEqual(policy?.Statement[0]?.Condition, { Bool: { "aws:SecureTransport": "false" } });
  assert.deepEqual(
    resources("AWS::Logs::LogGroup").map((group) => group.Properties),
    [{ RetentionInDays: 90 }],
  );
});

test("FidantWatch's one role carries no permissions boundary, which the management account doesn't have", () => {
  const roles = resources("AWS::IAM::Role");
  assert.equal(roles.length, 1);
  assert.equal(roles[0]?.Properties.PermissionsBoundary, undefined);
});

test("FidantWatch's topic emails budget-alert@fidant.se and nothing else", () => {
  assert.deepEqual(
    resources("AWS::SNS::Subscription").map(({ Properties: { TopicArn, ...rest } }) => rest),
    [{ Endpoint: "budget-alert@fidant.se", Protocol: "email" }],
  );
});
