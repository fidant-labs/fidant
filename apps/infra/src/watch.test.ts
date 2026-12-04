import assert from "node:assert/strict";
import { test } from "node:test";
import { App } from "aws-cdk-lib";
import { addStacks } from "./app.ts";
import { watches } from "./watch.ts";
import { samples } from "./watch-samples.ts";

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

type Node =
  | { op: "&&"; left: Node; right: Node }
  | { op: "||"; left: Node; right: Node }
  | { op: "=" | "!="; path: string[]; value: string }
  | { op: "IS"; path: string[]; value: boolean | null }
  | { op: "NOT EXISTS"; path: string[] };

const glob = (value: string) =>
  new RegExp(`^${value.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`);

// Parses only the subset of CloudWatch Logs' JSON pattern syntax that the watches use.
function parse(pattern: string): Node {
  const tokens = pattern.match(/"[^"]*"|\$\.[A-Za-z.]+|&&|\|\||!=|=|[{}()]|[A-Z]+/g) ?? [];
  assert.equal(tokens.join(""), pattern.replace(/\s+(?=([^"]*"[^"]*")*[^"]*$)/g, ""));
  let at = 0;
  const take = (expected?: string) => {
    const token = tokens[at++];
    assert.ok(token !== undefined && (expected === undefined || token === expected), pattern);
    return token;
  };
  const condition = (): Node => {
    if (tokens[at] === "(") {
      take("(");
      const node = or();
      take(")");
      return node;
    }
    const path = take().slice(2).split(".");
    const op = take();
    if (op === "IS") {
      return { op, path, value: { TRUE: true, FALSE: false, NULL: null }[take()] ?? assert.fail() };
    }
    if (op === "NOT") {
      take("EXISTS");
      return { op: "NOT EXISTS", path };
    }
    assert.ok(op === "=" || op === "!=", pattern);
    const value = take();
    assert.match(value, /^"[^"]*"$/);
    return { op, path, value: value.slice(1, -1) };
  };
  const and = (): Node => {
    let node = condition();
    while (tokens[at] === "&&") {
      take();
      node = { op: "&&", left: node, right: condition() };
    }
    return node;
  };
  const or = (): Node => {
    let node = and();
    while (tokens[at] === "||") {
      take();
      node = { op: "||", left: node, right: and() };
    }
    return node;
  };
  take("{");
  const node = or();
  take("}");
  assert.equal(at, tokens.length, pattern);
  return node;
}

function matches(node: Node, event: Record<string, unknown>): boolean {
  if (node.op === "&&") {
    return matches(node.left, event) && matches(node.right, event);
  }
  if (node.op === "||") {
    return matches(node.left, event) || matches(node.right, event);
  }
  const field = node.path.reduce<unknown>(
    (value, key) =>
      value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined,
    event,
  );
  if (node.op === "NOT EXISTS") {
    return field === undefined;
  }
  if (node.op === "IS") {
    return field === node.value;
  }
  if (typeof field !== "string") {
    return false;
  }
  return glob(node.value).test(field) === (node.op === "=");
}

test("each watch's pattern parses, stays within 1,024 characters and names an eventName at most once", () => {
  for (const { name, pattern } of watches) {
    parse(pattern);
    assert.ok(pattern.length <= 1024, name);
    const names = [...pattern.matchAll(/\$\.eventName = "([^"]+)"/g)].map(([, n]) => n);
    assert.equal(new Set(names).size, names.length, name);
  }
});

test("each watch's pattern matches its sample events and misses its others", () => {
  assert.deepEqual(
    Object.keys(samples),
    watches.map(({ name }) => name),
  );
  for (const { name, pattern } of watches) {
    const node = parse(pattern);
    const sample = samples[name] ?? assert.fail(name);
    assert.ok(sample.match.length > 0 && sample.miss.length > 0, name);
    assert.ok(sample.match.length + sample.miss.length <= 50, name);
    for (const event of sample.match) {
      assert.ok(matches(node, event), `${name} misses ${JSON.stringify(event)}`);
    }
    for (const event of sample.miss) {
      assert.ok(!matches(node, event), `${name} matches ${JSON.stringify(event)}`);
    }
  }
});

test("each eventName a watch lists matches one of its sample events", () => {
  for (const { name, pattern } of watches) {
    const names = [...pattern.matchAll(/\(\$\.eventName = "([^"]+)"\)/g)].map((m) => m[1] ?? "");
    for (const listed of names) {
      assert.ok(
        samples[name]?.match.some((event) => glob(listed).test(String(event.eventName))),
        `${name}: ${listed}`,
      );
    }
  }
});

test("FidantWatch has a metric filter and an alarm named Fidant AWS for each watch, emailing the topic on alarm and on OK", () => {
  const filters = resources("AWS::Logs::MetricFilter").map((filter) => filter.Properties);
  assert.deepEqual(
    filters.map(({ LogGroupName, ...rest }) => rest),
    watches.map(({ name, metric, pattern }) => ({
      FilterName: name,
      FilterPattern: pattern,
      MetricTransformations: [{ MetricName: metric, MetricNamespace: "Fidant", MetricValue: "1" }],
    })),
  );
  const alarms = resources("AWS::CloudWatch::Alarm").map((alarm) => alarm.Properties);
  assert.deepEqual(
    alarms.map(({ AlarmActions, OKActions, ...rest }) => rest),
    watches.map(({ name, metric, silent }) => ({
      AlarmName: name,
      Namespace: "Fidant",
      MetricName: metric,
      Statistic: "Sum",
      Threshold: 1,
      ...(silent
        ? {
            Period: 3600,
            EvaluationPeriods: 3,
            ComparisonOperator: "LessThanThreshold",
            TreatMissingData: "breaching",
          }
        : {
            Period: 300,
            EvaluationPeriods: 1,
            ComparisonOperator: "GreaterThanOrEqualToThreshold",
            TreatMissingData: "notBreaching",
          }),
    })),
  );
  const [topic] = Object.keys(watchStack().template.Resources).filter((id) =>
    id.startsWith("Alerts"),
  );
  for (const { AlarmName, AlarmActions, OKActions } of alarms) {
    assert.ok(String(AlarmName).startsWith("Fidant AWS "));
    assert.deepEqual(
      [AlarmActions, OKActions],
      [[{ Ref: topic }], [{ Ref: topic }]],
      String(AlarmName),
    );
  }
  for (const { name } of watches) {
    assert.match(name, /^[^:*]{1,512}$/);
  }
});
