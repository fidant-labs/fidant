import assert from "node:assert/strict";
import { test } from "node:test";
import { App, Stack } from "aws-cdk-lib";
import { addStacks } from "./app.ts";
import { relayOutput, relays } from "./config.ts";
import { ownStacks, usedServices, watches as watchesFor } from "./watch.ts";
import { samples as samplesFor } from "./watch-samples.ts";

const mgmtAccount = "444444444444";
const orgId = "o-abcdefghij";
const members = ["222222222222", "333333333333"];
const watches = watchesFor(members);
const samples = samplesFor(members);
const relayOutputs = JSON.stringify(
  Object.fromEntries(relays.map(({ id }) => [relayOutput(id), "13.53.0.1"])),
);

type Resource = { Type: string; Properties: Record<string, unknown> };

function watchStack() {
  const app = new App();
  addStacks(app, {
    CDK_DEFAULT_ACCOUNT: mgmtAccount,
    FIDANT_DNS_ACCOUNT: members[0],
    FIDANT_POC_ACCOUNT: members[1],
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

type Statement = {
  Effect: string;
  Principal?: { Service?: string };
  Action: string | string[];
  Resource: unknown;
  Condition?: Record<string, Record<string, unknown>>;
};

const trailArn = {
  "Fn::Join": [
    "",
    ["arn:", { Ref: "AWS::Partition" }, `:cloudtrail:eu-north-1:${mgmtAccount}:trail/fidant-watch`],
  ],
};

test("only fidant-watch may write into the trail's bucket: CloudTrail is refused for any other trail, and writes the organization's logs only under its prefix", () => {
  const [policy] = resources("AWS::S3::BucketPolicy");
  assert.ok(policy);
  const statements = (
    policy.Properties.PolicyDocument as { Statement: Statement[] }
  ).Statement.filter((statement) => statement.Principal?.Service === "cloudtrail.amazonaws.com");
  const [deny, ...denies] = statements.filter((statement) => statement.Effect === "Deny");
  assert.equal(denies.length, 0);
  assert.deepEqual(
    [deny?.Action, deny?.Condition],
    [["s3:GetBucketAcl", "s3:PutObject"], { StringNotEquals: { "aws:SourceArn": trailArn } }],
  );
  const [bucket] = Object.entries(watchStack().template.Resources as Record<string, Resource>)
    .filter(([, resource]) => resource.Type === "AWS::S3::Bucket")
    .map(([id]) => ({ "Fn::GetAtt": [id, "Arn"] }));
  assert.deepEqual(deny?.Resource, [bucket, { "Fn::Join": ["", [bucket, "/*"]] }]);
  const organization = statements.filter((statement) =>
    JSON.stringify(statement.Resource).includes(`/AWSLogs/${orgId}/*`),
  );
  assert.deepEqual(
    organization.map(({ Effect, Action, Condition }) => [Effect, Action, Condition]),
    [
      [
        "Allow",
        "s3:PutObject",
        {
          StringEquals: { "s3:x-amz-acl": "bucket-owner-full-control", "aws:SourceArn": trailArn },
        },
      ],
    ],
  );
  assert.deepEqual(
    statements
      .filter((statement) => statement.Effect === "Allow")
      .map(({ Action }) => Action)
      .sort(),
    ["s3:GetBucketAcl", "s3:PutObject", "s3:PutObject"],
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
  | { op: ">="; path: string[]; value: number }
  | { op: "IS"; path: string[]; value: boolean }
  | { op: "NOT EXISTS"; path: string[] };

const glob = (value: string) =>
  new RegExp(`^${value.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`);

// Parses only the subset of CloudWatch Logs' JSON pattern syntax that the watches use.
function parse(pattern: string): Node {
  const tokens =
    pattern.match(/"[^"]*"|\$\.[A-Za-z0-9.[\]]+|&&|\|\||!=|>=|=|[{}()]|[A-Z]+|\d+/g) ?? [];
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
    assert.equal(tokens[at - 1], "(", `a condition outside parentheses in ${pattern}`);
    const leaf = (): Node => {
      const path = take()
        .slice(2)
        .split(/[.[\]]+/)
        .filter(Boolean);
      const op = take();
      if (op === "IS") {
        return { op, path, value: { TRUE: true, FALSE: false }[take()] ?? assert.fail(pattern) };
      }
      if (op === "NOT") {
        take("EXISTS");
        return { op: "NOT EXISTS", path };
      }
      if (op === ">=") {
        return { op, path, value: Number(take()) };
      }
      assert.ok(op === "=" || op === "!=", pattern);
      const value = take();
      assert.match(value, /^"[^"]*"$/);
      return { op, path, value: value.slice(1, -1) };
    };
    const node = leaf();
    assert.equal(tokens[at], ")", `a condition outside parentheses in ${pattern}`);
    return node;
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
  if (node.op === ">=") {
    return typeof field === "number" && field >= node.value;
  }
  // CloudWatch's `!=` misses an absent field, as dev.classmethod.jp observed; step 7 of 0087's runbook checks it.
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

test("the new stack watches know each account's own stacks by Region: those addStacks makes there", () => {
  const made = (account: string, more: Record<string, string> = {}) => {
    const app = new App();
    addStacks(app, {
      CDK_DEFAULT_ACCOUNT: account,
      FIDANT_DNS_ACCOUNT: members[0],
      FIDANT_POC_ACCOUNT: members[1],
      FIDANT_RELAY_OUTPUTS: relayOutputs,
      ...more,
    });
    const byRegion: Record<string, string[]> = {};
    for (const stack of app.node.children.filter(Stack.isStack)) {
      byRegion[stack.region] = [...(byRegion[stack.region] ?? []), stack.stackName];
    }
    return sorted(byRegion);
  };
  const sorted = (byRegion: Record<string, string[]>) =>
    Object.fromEntries(
      Object.entries(byRegion).map(([region, names]) => [region, [...names].sort()]),
    );
  assert.deepEqual(sorted(ownStacks.dns), made(members[0] ?? ""));
  assert.deepEqual(sorted(ownStacks.poc), made(members[1] ?? ""));
  assert.deepEqual(
    sorted(ownStacks.mgmt),
    made(mgmtAccount, { FIDANT_MGMT_ACCOUNT: mgmtAccount, FIDANT_ORG_ID: orgId }),
  );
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

const eventSources: Record<string, string> = {
  "AWS::CertificateManager": "acm",
  "AWS::CloudFront": "cloudfront",
  "AWS::CloudWatch": "monitoring",
  "AWS::EC2": "ec2",
  "AWS::ECR": "ecr",
  "AWS::ECS": "ecs",
  "AWS::ElasticLoadBalancingV2": "elasticloadbalancing",
  "AWS::Events": "events",
  "AWS::IAM": "iam",
  "AWS::KMS": "kms",
  "AWS::Lambda": "lambda",
  "AWS::Lightsail": "lightsail",
  "AWS::Logs": "logs",
  "AWS::PricingPlanManager": "pricingplanmanager",
  "AWS::Route53": "route53",
  "AWS::S3": "s3",
  "AWS::SES": "ses",
  "AWS::SNS": "sns",
  "AWS::SecretsManager": "secretsmanager",
  "AWS::WAFv2": "wafv2",
};

const extraSources: Record<string, string> = {
  cloudformation: "every deploy calls it",
};

const readOnlyActions = [
  "sts:AssumeRole",
  "sts:AssumeRoleWithWebIdentity",
  "sts:AssumeRoleWithSAML",
];

function sdkServices(properties: string) {
  return [...properties.matchAll(/\\"service\\":\\"(?:@aws-sdk\/client-)?([A-Za-z0-9-]+)\\"/g)].map(
    ([, service]) => String(service).toLowerCase(),
  );
}

test("a custom resource's service counts by its bare name and by CDK's @aws-sdk/client- name", () => {
  const properties = (service: string) =>
    JSON.stringify({ Create: JSON.stringify({ service, action: "PutInstancePublicPorts" }) });
  assert.deepEqual(sdkServices(properties("Lightsail")), ["lightsail"]);
  assert.deepEqual(sdkServices(properties("@aws-sdk/client-lightsail")), ["lightsail"]);
});

function memberServices() {
  const found = new Set(Object.keys(extraSources));
  for (const account of members) {
    const app = new App();
    addStacks(app, {
      CDK_DEFAULT_ACCOUNT: account,
      FIDANT_DNS_ACCOUNT: members[0],
      FIDANT_POC_ACCOUNT: members[1],
      FIDANT_RELAY_OUTPUTS: relayOutputs,
    });
    for (const stack of app.synth().stacks) {
      for (const resource of Object.values(stack.template.Resources) as Resource[]) {
        const properties = resource.Properties ?? {};
        const text = JSON.stringify(properties);
        if (resource.Type === "Custom::AWS") {
          const services = sdkServices(text);
          assert.ok(services.length > 0, `${stack.stackName}: a Custom::AWS names no service`);
          for (const service of services) {
            found.add(service);
          }
          continue;
        }
        if (resource.Type.startsWith("Custom::")) {
          continue;
        }
        const namespace = resource.Type.split("::").slice(0, 2).join("::");
        found.add(eventSources[namespace] ?? assert.fail(`${stack.stackName}: ${resource.Type}`));
        if (text.includes(":iam::aws:policy/service-role/AWSLambdaBasicExecutionRole")) {
          found.add("logs");
        }
        const documents = [
          properties.PolicyDocument,
          ...((properties.Policies as { PolicyDocument: unknown }[] | undefined) ?? []).map(
            (policy) => policy.PolicyDocument,
          ),
        ] as ({ Statement: Statement[] } | undefined)[];
        for (const statement of documents.flatMap((document) => document?.Statement ?? [])) {
          for (const action of statement.Effect === "Allow" ? [statement.Action].flat() : []) {
            if (action !== "*" && !readOnlyActions.includes(action)) {
              found.add(action.split(":")[0] ?? "");
            }
          }
        }
      }
    }
  }
  return [...found].sort();
}

test("the unused service watch's allow-list is exactly the services the member accounts' templates make, call through a custom resource or let a role write, and CloudFormation", () => {
  assert.deepEqual(memberServices(), [...usedServices].sort());
});

test("the unused service watch counts only writes in the member accounts, which it names from props, and no account ID is committed in a pattern", () => {
  const pattern = watches.find(
    ({ name }) => name === "Fidant AWS write to an unused service",
  )?.pattern;
  for (const account of members) {
    assert.ok(pattern?.includes(`($.recipientAccountId = "${account}")`));
  }
  assert.notEqual(
    watchesFor(["111111111111", "999999999999"]).find(
      ({ metric }) => metric === "WriteToUnusedService",
    )?.pattern,
    pattern,
  );
  for (const { pattern: other, metric } of watchesFor([])) {
    assert.doesNotMatch(other, /\d{12}/, metric);
  }
});
