import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { App, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { addStacks } from "./app.ts";
import {
  certificateIds,
  certificateRecords,
  hostedZoneIds,
  pageTargets,
  relayCapRoleName,
  relayMasterGeneration,
  relayName,
  relayOutput,
  relays,
  signalName,
  signals,
  siteDistributionId,
  siteNames,
  zoneNames,
} from "./config.ts";
import { DnsStack } from "./dns.ts";
import { edgeFunctionCode } from "./edge-code.ts";
import { PagesStack } from "./pages.ts";
import { boxLines, metricLine, overageLine, statusLines } from "./relay-cap/cap.mts";
import { SignalStack } from "./signal.ts";
import { renderRelayUserData } from "./user-data.ts";

const account = "111111111111";
const dnsAccount = "222222222222";
const pocAccount = "333333333333";
const fixturePages: Record<string, string> = {
  "fidant.se": "d1se.cloudfront.net",
  "fidant.eu": "d2eu.cloudfront.net",
  "fidant.org": "d3org.cloudfront.net",
};

const dns = Template.fromStack(
  new DnsStack(new App(), "Dns", {
    env: { account, region: "eu-north-1" },
    mail: {
      apexTxt: ["verify=1", "v=spf1 include:mail.example ~all"],
      mx: [{ priority: 10, hostName: "mx.example" }],
      cnames: [{ name: "key._domainkey", value: "key.example" }],
      dmarc: "v=DMARC1; p=quarantine",
    },
    relayAddresses: { sto: "198.51.100.7", fra: "198.51.100.8" },
    signalTargets: { sto: "fidant-signal-1.eu-north-1.elb.amazonaws.com" },
    pageTargets: fixturePages,
    certificateRecords: [],
  }),
);

function zoneRef(zoneName: string): { Ref: string } {
  const [id] = Object.entries(dns.findResources("AWS::Route53::HostedZone")).find(
    ([, zone]) => zone.Properties.Name === `${zoneName}.`,
  ) ?? [""];
  return { Ref: id };
}

const relayAddresses: Record<string, string> = Object.fromEntries(
  relays.map(({ id }, index) => [id, `13.53.0.${index + 1}`]),
);
const relayOutputs: Record<string, unknown> = Object.fromEntries(
  relays.map(({ id }) => [relayOutput(id), relayAddresses[id]]),
);

function stacksFor(
  currentAccount: string | undefined,
  outputs: string | null = JSON.stringify(relayOutputs),
): Stack[] {
  const app = new App();
  addStacks(app, {
    CDK_DEFAULT_ACCOUNT: currentAccount,
    FIDANT_DNS_ACCOUNT: dnsAccount,
    FIDANT_POC_ACCOUNT: pocAccount,
    FIDANT_RELAY_OUTPUTS: outputs ?? undefined,
  });
  return app.node.children.filter((child) => child instanceof Stack);
}

test("the fidant-dns account gets the protected DNS and DNSSEC stacks and the CI stack", () => {
  const stacks = stacksFor(dnsAccount);
  assert.deepEqual(
    stacks.map((stack) => [stack.stackName, stack.region, stack.terminationProtection]),
    [
      ["FidantDns", "eu-north-1", true],
      ["FidantCi", "eu-north-1", false],
      ["FidantDnssec", "us-east-1", true],
    ],
  );
});

test("without FidantApp's relay outputs the fidant-dns account has no FidantDns, says so on stderr, and FidantCi and FidantDnssec still synthesize", (t) => {
  for (const outputs of [null, ""]) {
    const stderr = t.mock.method(console, "error", () => {});
    const stacks = stacksFor(dnsAccount, outputs);
    assert.deepEqual(
      stacks.map((stack) => stack.stackName),
      ["FidantCi", "FidantDnssec"],
    );
    for (const stack of stacks) {
      assert.ok(Template.fromStack(stack).toJSON().Resources, stack.stackName);
    }
    assert.equal(stderr.mock.callCount(), 1);
    const [line] = stderr.mock.calls[0]?.arguments ?? [];
    assert.match(line, /^[^\n]*FIDANT_RELAY_OUTPUTS[^\n]*docs\/runbooks\/infra-deploys\.md[^\n]*$/);
    stderr.mock.restore();
  }
  const stderr = t.mock.method(console, "error", () => {});
  stacksFor(dnsAccount);
  assert.equal(stderr.mock.callCount(), 0);
});

test("FidantDns refuses relay outputs that miss a relay, add one, or hold anything but a public IPv4 address", () => {
  const [first] = relays;
  assert.ok(first, "no relay in the config");
  const name = relayOutput(first.id);
  const others = Object.fromEntries(Object.entries(relayOutputs).filter(([key]) => key !== name));
  const refused = [
    "null",
    "[]",
    '"13.53.0.1"',
    "{}",
    JSON.stringify(others),
    JSON.stringify({ ...relayOutputs, [relayOutput(`${first.id}x`)]: "13.53.0.99" }),
    JSON.stringify({ ...others, [relayOutput(`${first.id}x`)]: relayOutputs[name] }),
    ...[
      "0.1.2.3",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "192.0.0.8",
      "192.0.2.7",
      "192.88.99.1",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.7",
      "203.0.113.7",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
      "2001:db8::1",
      "013.53.0.1",
      " 13.53.0.1",
      "sto.relay.fidant.se",
      "",
      1,
      null,
      ["13.53.0.1"],
    ].map((address) => JSON.stringify({ ...relayOutputs, [name]: address })),
  ];
  for (const outputs of refused) {
    assert.throws(
      () => stacksFor(dnsAccount, outputs),
      /FIDANT_RELAY_OUTPUTS must hold .*RelayStoIp.* and nothing else, each a public IPv4 address/,
      outputs,
    );
  }
  assert.throws(
    () => stacksFor(dnsAccount, "not json"),
    (error: Error) =>
      /^FIDANT_RELAY_OUTPUTS must hold .*RelayStoIp.* and nothing else, each a public IPv4 address/.test(
        error.message,
      ) && error.cause instanceof SyntaxError,
  );
  assert.ok(stacksFor(pocAccount, "not json").length > 0);
});

test("the committed config names the hosted zone that FidantDnssec signs for every zone", () => {
  assert.deepEqual(Object.keys(hostedZoneIds), zoneNames);
  for (const id of Object.values(hostedZoneIds)) {
    assert.match(id, /^Z[0-9A-Z]{10,32}$/);
  }
});

test("the fidant-poc account gets the CI, FidantApp, certificate and pages bucket stacks, and pages and signaling once their certificates are", () => {
  const stacks = stacksFor(pocAccount);
  assert.deepEqual(
    stacks.map((stack) => [stack.stackName, stack.region]),
    [
      ["FidantCi", "eu-north-1"],
      ["FidantApp", "eu-north-1"],
      ["FidantPagesCerts", "us-east-1"],
      ["FidantSignalCerts", "eu-north-1"],
      ...(zoneNames.every((zone) => certificateIds.pages[zone])
        ? [["FidantPages", "us-east-1"]]
        : []),
      ["FidantPagesBucket", "eu-north-1"],
      ...(certificateIds.signal.sto ? [["FidantSignal", "eu-north-1"]] : []),
    ],
  );
});

test("FidantSignal never synthesizes a listener without the committed signaling certificate", () => {
  const stack = stacksFor(pocAccount).find((child) => child.stackName === "FidantSignal");
  const id = certificateIds.signal.sto;
  if (!id) {
    assert.equal(stack, undefined);
    return;
  }
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  Template.fromStack(stack as Stack).hasResourceProperties(
    "AWS::ElasticLoadBalancingV2::Listener",
    { Certificates: [{ CertificateArn: certificateArn(id) }] },
  );
});

const testCertificate = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

function certificateArn(id: string) {
  return {
    "Fn::Join": [
      "",
      ["arn:", { Ref: "AWS::Partition" }, `:acm:eu-north-1:${pocAccount}:certificate/${id}`],
    ],
  };
}

function signalApp(generation = relayMasterGeneration): { app: App; signal: Template } {
  const app = new App();
  const stack = new SignalStack(app, "FidantSignal", {
    env: { account: pocAccount, region: "eu-north-1" },
    certificateId: testCertificate,
    relayMasterGeneration: generation,
  });
  return { app, signal: Template.fromStack(stack) };
}

function onlyOf(template: Template, type: string) {
  const resources = Object.entries(template.findResources(type));
  assert.equal(resources.length, 1, type);
  const [id, resource] = resources[0] ?? [];
  return { id: id ?? "", properties: resource?.Properties };
}

test("signaling runs in one VPC with two public subnets in two zones, no NAT, no flow logs and no IPv6", () => {
  const { app, signal } = signalApp();
  assert.equal(app.synth().manifest.missing, undefined);
  const dependencies = app.synth().getStackByName("FidantSignal").dependencies;
  assert.deepEqual(
    dependencies.filter((dependency) => dependency.manifest.type !== "cdk:asset-manifest"),
    [],
  );
  assert.doesNotMatch(JSON.stringify(signal.toJSON()), /Fn::ImportValue/);
  for (const [type, count] of [
    ["AWS::EC2::VPC", 1],
    ["AWS::EC2::Subnet", 2],
    ["AWS::EC2::InternetGateway", 1],
    ["AWS::EC2::NatGateway", 0],
    ["AWS::EC2::EIP", 0],
    ["AWS::EC2::FlowLog", 0],
    ["AWS::EC2::VPCCidrBlock", 0],
    ["AWS::EC2::EgressOnlyInternetGateway", 0],
    ["AWS::Lambda::Function", 0],
  ] as const) {
    signal.resourceCountIs(type, count);
  }
  assert.deepEqual(
    Object.values(signal.findResources("AWS::EC2::Subnet")).map((subnet) => [
      subnet.Properties.AvailabilityZone,
      subnet.Properties.CidrBlock,
      subnet.Properties.Ipv6CidrBlock,
    ]),
    [
      ["eu-north-1a", "10.0.0.0/24", undefined],
      ["eu-north-1b", "10.0.1.0/24", undefined],
    ],
  );
  const routes = Object.values(signal.findResources("AWS::EC2::Route")).map((route) => [
    route.Properties.DestinationCidrBlock,
    route.Properties.GatewayId,
  ]);
  const gateway = { Ref: onlyOf(signal, "AWS::EC2::InternetGateway").id };
  assert.deepEqual(routes, [
    ["0.0.0.0/0", gateway],
    ["0.0.0.0/0", gateway],
  ]);
});

test("the signaling load balancer listens only on 443, with the signaling certificate and TLS 1.2 or later", () => {
  const { signal } = signalApp();
  const balancer = onlyOf(signal, "AWS::ElasticLoadBalancingV2::LoadBalancer");
  assert.equal(balancer.properties.Name, "fidant-signal");
  assert.equal(balancer.properties.Scheme, "internet-facing");
  assert.equal(balancer.properties.Type, "application");
  assert.equal(balancer.properties.IpAddressType, undefined);
  const targets = onlyOf(signal, "AWS::ElasticLoadBalancingV2::TargetGroup");
  assert.deepEqual(onlyOf(signal, "AWS::ElasticLoadBalancingV2::Listener").properties, {
    LoadBalancerArn: { Ref: balancer.id },
    Port: 443,
    Protocol: "HTTPS",
    SslPolicy: "ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09",
    Certificates: [{ CertificateArn: certificateArn(testCertificate) }],
    DefaultActions: [{ Type: "forward", TargetGroupArn: { Ref: targets.id } }],
  });
  signal.resourceCountIs("AWS::ElasticLoadBalancingV2::ListenerRule", 0);
  signal.resourceCountIs("AWS::ElasticLoadBalancingV2::ListenerCertificate", 0);
  const group = balancer.properties.SecurityGroups[0]["Fn::GetAtt"][0];
  assert.deepEqual(balancer.properties.SecurityGroups, [{ "Fn::GetAtt": [group, "GroupId"] }]);
  assert.deepEqual(
    signal.findResources("AWS::EC2::SecurityGroup")[group]?.Properties.SecurityGroupIngress,
    [
      {
        CidrIp: "0.0.0.0/0",
        Description: "Allow from anyone on port 443",
        FromPort: 443,
        IpProtocol: "tcp",
        ToPort: 443,
      },
    ],
  );
  assert.deepEqual(
    Object.values(signal.findResources("AWS::EC2::SecurityGroupIngress")).filter(
      (rule) => rule.Properties.GroupId["Fn::GetAtt"]?.[0] === group,
    ),
    [],
  );
});

test("the signaling load balancer keeps no logs and appends the client's address without its port", () => {
  const { signal } = signalApp();
  const balancer = onlyOf(signal, "AWS::ElasticLoadBalancingV2::LoadBalancer");
  assert.deepEqual(balancer.properties.LoadBalancerAttributes, [
    { Key: "deletion_protection.enabled", Value: "false" },
    { Key: "idle_timeout.timeout_seconds", Value: "120" },
    { Key: "routing.http.xff_header_processing.mode", Value: "append" },
    { Key: "routing.http.xff_client_port.enabled", Value: "false" },
  ]);
  for (const type of [
    "AWS::Logs::DeliverySource",
    "AWS::Logs::Delivery",
    "AWS::Logs::DeliveryDestination",
    "AWS::S3::Bucket",
    "AWS::WAFv2::WebACLAssociation",
  ]) {
    signal.resourceCountIs(type, 0);
  }
});

test("the signaling targets are checked over HTTPS on /relay-status, and a deregistered one is let go after 5 seconds", () => {
  const { signal } = signalApp();
  const { VpcId, ...targets } = onlyOf(
    signal,
    "AWS::ElasticLoadBalancingV2::TargetGroup",
  ).properties;
  assert.deepEqual(VpcId, { Ref: onlyOf(signal, "AWS::EC2::VPC").id });
  assert.deepEqual(targets, {
    TargetType: "ip",
    Protocol: "HTTPS",
    Port: 8443,
    HealthCheckProtocol: "HTTPS",
    HealthCheckPath: "/relay-status",
    Matcher: { HttpCode: "200" },
    HealthCheckIntervalSeconds: 10,
    HealthCheckTimeoutSeconds: 5,
    HealthyThresholdCount: 2,
    UnhealthyThresholdCount: 2,
    TargetGroupAttributes: [
      { Key: "deregistration_delay.timeout_seconds", Value: "5" },
      { Key: "stickiness.enabled", Value: "false" },
    ],
  });
});

test("FidantSignal outputs only the load balancer's DNS name", () => {
  const { signal } = signalApp();
  assert.deepEqual(signal.toJSON().Outputs, {
    LoadBalancerDnsName: {
      Value: {
        "Fn::GetAtt": [onlyOf(signal, "AWS::ElasticLoadBalancingV2::LoadBalancer").id, "DNSName"],
      },
    },
  });
});

function container(signal: Template) {
  const definitions = onlyOf(signal, "AWS::ECS::TaskDefinition").properties.ContainerDefinitions;
  assert.equal(definitions.length, 1);
  return definitions[0];
}

function idNamed(signal: Template, type: string, prefix: string): string {
  const ids = Object.keys(signal.findResources(type)).filter((id) => id.startsWith(prefix));
  assert.equal(ids.length, 1, prefix);
  return ids[0] ?? "";
}

const secretNamed = (signal: Template, prefix: string) =>
  idNamed(signal, "AWS::SecretsManager::Secret", prefix);
const slackSecrets = ["SlackSigningSecret", "SlackTargetKey", "SlackClientSecret"];
const groupNamed = (signal: Template, prefix: string) =>
  idNamed(signal, "AWS::EC2::SecurityGroup", prefix);

test("signaling runs as one Fargate task and never two, with no exec and no scaling", () => {
  const { signal } = signalApp();
  const cluster = onlyOf(signal, "AWS::ECS::Cluster");
  assert.deepEqual(cluster.properties, {
    ClusterName: "fidant",
    ClusterSettings: [{ Name: "containerInsights", Value: "disabled" }],
  });
  assert.deepEqual(onlyOf(signal, "AWS::ECS::Service").properties, {
    ServiceName: "fidant-signal",
    Cluster: { Ref: cluster.id },
    TaskDefinition: { Ref: onlyOf(signal, "AWS::ECS::TaskDefinition").id },
    LaunchType: "FARGATE",
    DesiredCount: 1,
    DeploymentConfiguration: {
      Alarms: { AlarmNames: [], Enable: false, Rollback: false },
      DeploymentCircuitBreaker: { Enable: true, Rollback: true },
      MaximumPercent: 100,
      MinimumHealthyPercent: 0,
    },
    DeploymentController: { Type: "ECS" },
    AvailabilityZoneRebalancing: "DISABLED",
    EnableExecuteCommand: false,
    EnableECSManagedTags: false,
    HealthCheckGracePeriodSeconds: 60,
    LoadBalancers: [
      {
        ContainerName: "signal",
        ContainerPort: 8443,
        TargetGroupArn: { Ref: onlyOf(signal, "AWS::ElasticLoadBalancingV2::TargetGroup").id },
      },
    ],
    NetworkConfiguration: {
      AwsvpcConfiguration: {
        AssignPublicIp: "ENABLED",
        SecurityGroups: [{ "Fn::GetAtt": [groupNamed(signal, "ServiceSecurityGroup"), "GroupId"] }],
        Subnets: Object.keys(signal.findResources("AWS::EC2::Subnet")).map((id) => ({ Ref: id })),
      },
    },
  });
  for (const type of [
    "AWS::ApplicationAutoScaling::ScalableTarget",
    "AWS::ApplicationAutoScaling::ScalingPolicy",
    "AWS::ECS::CapacityProvider",
    "AWS::ECS::ClusterCapacityProviderAssociations",
  ]) {
    signal.resourceCountIs(type, 0);
  }
});

test("the task runs the live image as node on a read-only root, with one writable directory and no health check", () => {
  const { signal } = signalApp();
  const { ContainerDefinitions, ExecutionRoleArn, TaskRoleArn, ...task } = onlyOf(
    signal,
    "AWS::ECS::TaskDefinition",
  ).properties;
  assert.deepEqual(task, {
    Family: "fidant-signal",
    Cpu: "256",
    Memory: "512",
    NetworkMode: "awsvpc",
    RequiresCompatibilities: ["FARGATE"],
    RuntimePlatform: { CpuArchitecture: "X86_64", OperatingSystemFamily: "LINUX" },
  });
  const { Environment, Secrets, LogConfiguration, ...rest } = container(signal);
  assert.deepEqual(rest, {
    Name: "signal",
    Essential: true,
    Image: {
      "Fn::Join": [
        "",
        [`${pocAccount}.dkr.ecr.eu-north-1.`, { Ref: "AWS::URLSuffix" }, "/fidant-signal:live"],
      ],
    },
    VersionConsistency: "enabled",
    User: "node",
    StopTimeout: 5,
    ReadonlyRootFilesystem: true,
    LinuxParameters: {
      Tmpfs: [
        {
          ContainerPath: "/run/fidant",
          Size: 1,
          MountOptions: ["noexec", "nosuid", "nodev", "uid=1000", "gid=1000", "mode=700"],
        },
      ],
    },
    PortMappings: [{ ContainerPort: 8443, Protocol: "tcp" }],
  });
  assert.deepEqual(LogConfiguration, {
    LogDriver: "awslogs",
    Options: {
      "awslogs-group": { Ref: onlyOf(signal, "AWS::Logs::LogGroup").id },
      "awslogs-stream-prefix": "signal",
      "awslogs-region": "eu-north-1",
    },
  });
});

test("the container gets exactly the image's settings, and the relay master and Slack's three only as secrets", () => {
  const { signal } = signalApp();
  const { Environment, Secrets } = container(signal);
  const subnets: string[] = Object.values(signal.findResources("AWS::EC2::Subnet")).map(
    (subnet) => subnet.Properties.CidrBlock,
  );
  assert.deepEqual(Environment, [
    { Name: "SIGNALING_ONLY", Value: "1" },
    { Name: "PUBLIC_ORIGIN", Value: "https://fidant.se" },
    { Name: "TRUSTED_PROXIES", Value: subnets.join(",") },
    { Name: "RELAYS_FILE", Value: "/app/apps/server/relays.json" },
    { Name: "RELAY_MASTER_FILE", Value: "/run/fidant/relay-master" },
    { Name: "CERT_DIR", Value: "/run/fidant/certs" },
    { Name: "STUN_URLS", Value: "stun:sto.relay.fidant.se:3478" },
    { Name: "HTTP_KEEP_ALIVE_MS", Value: "125000" },
    { Name: "SLACK_SIGNING_SECRET_FILE", Value: "/run/fidant/slack-signing-secret" },
    { Name: "SLACK_TARGET_KEY_FILE", Value: "/run/fidant/slack-target-key" },
    { Name: "SLACK_CLIENT_SECRET_FILE", Value: "/run/fidant/slack-client-secret" },
  ]);
  assert.ok(
    Environment.every(({ Name }: { Name: string }) => Name !== "SLACK_API_ORIGIN"),
    "SLACK_API_ORIGIN is for tests only: fidant.se's server calls https://slack.com",
  );
  assert.equal(subnets.length, 2);
  for (const range of subnets) {
    const [address = "", bits = ""] = range.split("/");
    const value = address.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
    assert.equal(value % 2 ** (32 - Number(bits)), 0, range);
  }
  assert.deepEqual(Secrets, [
    { Name: "RELAY_MASTER", ValueFrom: { Ref: secretNamed(signal, "RelayMaster") } },
    { Name: "SLACK_SIGNING_SECRET", ValueFrom: { Ref: secretNamed(signal, "SlackSigningSecret") } },
    { Name: "SLACK_TARGET_KEY", ValueFrom: { Ref: secretNamed(signal, "SlackTargetKey") } },
    { Name: "SLACK_CLIENT_SECRET", ValueFrom: { Ref: secretNamed(signal, "SlackClientSecret") } },
  ]);
});

test("Slack's three secrets start as a generated JSON placeholder, which the server takes as unset", () => {
  const { signal } = signalApp();
  const secrets = signal.findResources("AWS::SecretsManager::Secret");
  assert.equal(Object.keys(secrets).length, 4);
  for (const prefix of slackSecrets) {
    const id = secretNamed(signal, prefix);
    assert.match(id, new RegExp(`^${prefix}[0-9A-F]{8}$`));
    assert.deepEqual(secrets[id], {
      Type: "AWS::SecretsManager::Secret",
      Properties: {
        GenerateSecretString: {
          SecretStringTemplate: '{"unset":true}',
          GenerateStringKey: "placeholder",
          ExcludePunctuation: true,
        },
      },
      UpdateReplacePolicy: "Delete",
      DeletionPolicy: "Delete",
    });
  }
});

test("the relay master is 64 lowercase hex characters that AWS generates, and a new generation is a new secret", () => {
  const { signal } = signalApp();
  const id = secretNamed(signal, "RelayMaster");
  const secret = {
    id,
    properties: signal.findResources("AWS::SecretsManager::Secret")[id]?.Properties,
  };
  assert.match(secret.id, new RegExp(`^RelayMaster${relayMasterGeneration}[0-9A-F]{8}$`));
  assert.deepEqual(signal.findResources("AWS::SecretsManager::Secret")[secret.id], {
    Type: "AWS::SecretsManager::Secret",
    Properties: {
      GenerateSecretString: {
        PasswordLength: 64,
        ExcludeUppercase: true,
        ExcludePunctuation: true,
        ExcludeCharacters: "ghijklmnopqrstuvwxyz",
        IncludeSpace: false,
      },
    },
    UpdateReplacePolicy: "Delete",
    DeletionPolicy: "Delete",
  });
  const punctuation = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
  const alphabet = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).filter(
    (char) =>
      !punctuation.includes(char) &&
      !/[A-Z]/.test(char) &&
      !secret.properties.GenerateSecretString.ExcludeCharacters.includes(char),
  );
  assert.equal(alphabet.join(""), "0123456789abcdef");

  const next = signalApp(relayMasterGeneration + 1).signal;
  const nextSecret = secretNamed(next, "RelayMaster");
  assert.match(nextSecret, new RegExp(`^RelayMaster${relayMasterGeneration + 1}[0-9A-F]{8}$`));
  assert.deepEqual(container(next).Secrets[0], {
    Name: "RELAY_MASTER",
    ValueFrom: { Ref: nextSecret },
  });
  for (const prefix of slackSecrets) {
    assert.equal(secretNamed(next, prefix), secretNamed(signal, prefix), prefix);
  }
});

test("the service waits for the start-up role's policy, so a new task can read a secret a deploy grants", () => {
  const { signal } = signalApp();
  const policies = Object.keys(signal.findResources("AWS::IAM::Policy"));
  assert.equal(policies.length, 1);
  const services = Object.values(signal.findResources("AWS::ECS::Service"));
  assert.equal(services.length, 1);
  assert.ok(services[0]?.DependsOn?.includes(policies[0]), JSON.stringify(services[0]?.DependsOn));
});

test("the task role holds nothing, and the start-up role may only pull the image, write the logs and read the four secrets", () => {
  const { signal } = signalApp();
  const task = onlyOf(signal, "AWS::ECS::TaskDefinition").properties;
  const taskRole = task.TaskRoleArn["Fn::GetAtt"][0];
  const executionRole = task.ExecutionRoleArn["Fn::GetAtt"][0];
  signal.resourceCountIs("AWS::IAM::Role", 2);
  signal.resourceCountIs("AWS::IAM::ManagedPolicy", 0);
  for (const role of [taskRole, executionRole]) {
    assert.deepEqual(signal.findResources("AWS::IAM::Role")[role]?.Properties, {
      AssumeRolePolicyDocument: {
        Version: "2012-10-17",
        Statement: [
          {
            Action: "sts:AssumeRole",
            Effect: "Allow",
            Principal: { Service: "ecs-tasks.amazonaws.com" },
          },
        ],
      },
    });
  }
  const policies = Object.values(signal.findResources("AWS::IAM::Policy"));
  assert.equal(policies.length, 1);
  assert.deepEqual(policies[0]?.Properties.Roles, [{ Ref: executionRole }]);
  assert.deepEqual(policies[0]?.Properties.PolicyDocument.Statement, [
    {
      Action: [
        "ecr:BatchCheckLayerAvailability",
        "ecr:GetDownloadUrlForLayer",
        "ecr:BatchGetImage",
      ],
      Effect: "Allow",
      Resource: {
        "Fn::Join": [
          "",
          [
            "arn:",
            { Ref: "AWS::Partition" },
            `:ecr:eu-north-1:${pocAccount}:repository/fidant-signal`,
          ],
        ],
      },
    },
    { Action: "ecr:GetAuthorizationToken", Effect: "Allow", Resource: "*" },
    {
      Action: ["logs:CreateLogStream", "logs:PutLogEvents"],
      Effect: "Allow",
      Resource: { "Fn::GetAtt": [onlyOf(signal, "AWS::Logs::LogGroup").id, "Arn"] },
    },
    ...["RelayMaster", ...slackSecrets].map((prefix) => ({
      Action: ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"],
      Effect: "Allow",
      Resource: { Ref: secretNamed(signal, prefix) },
    })),
  ]);
});

test("signaling's log lines are kept 14 days, in the one log group the stack makes", () => {
  const { signal } = signalApp();
  const { id } = onlyOf(signal, "AWS::Logs::LogGroup");
  assert.deepEqual(signal.findResources("AWS::Logs::LogGroup")[id], {
    Type: "AWS::Logs::LogGroup",
    Properties: { RetentionInDays: 14 },
    UpdateReplacePolicy: "Delete",
    DeletionPolicy: "Delete",
  });
});

test("the task accepts only 8443 from the load balancer, which sends only there", () => {
  const { signal } = signalApp();
  const groups = signal.findResources("AWS::EC2::SecurityGroup");
  const balancerGroup = groupNamed(signal, "BalancerSecurityGroup");
  const serviceGroup = groupNamed(signal, "ServiceSecurityGroup");
  assert.equal(Object.keys(groups).length, 2);
  assert.equal(groups[serviceGroup]?.Properties.SecurityGroupIngress, undefined);
  assert.deepEqual(groups[serviceGroup]?.Properties.SecurityGroupEgress, [
    { CidrIp: "0.0.0.0/0", Description: "Allow all outbound traffic by default", IpProtocol: "-1" },
  ]);
  const rules = (type: string) =>
    Object.values(signal.findResources(type)).map((resource) => resource.Properties);
  assert.deepEqual(rules("AWS::EC2::SecurityGroupIngress"), [
    {
      Description: "Load balancer to target",
      GroupId: { "Fn::GetAtt": [serviceGroup, "GroupId"] },
      SourceSecurityGroupId: { "Fn::GetAtt": [balancerGroup, "GroupId"] },
      IpProtocol: "tcp",
      FromPort: 8443,
      ToPort: 8443,
    },
  ]);
  assert.deepEqual(rules("AWS::EC2::SecurityGroupEgress"), [
    {
      Description: "Load balancer to target",
      GroupId: { "Fn::GetAtt": [balancerGroup, "GroupId"] },
      DestinationSecurityGroupId: { "Fn::GetAtt": [serviceGroup, "GroupId"] },
      IpProtocol: "tcp",
      FromPort: 8443,
      ToPort: 8443,
    },
  ]);
});

test("the release role names this stack's service and image repository", () => {
  const { signal } = signalApp();
  const ci = ciTemplate(pocAccount);
  const [releaseRole] = roleNamed(ci, "fidant-release");
  const resources = roleStatements(ci, releaseRole).map(
    (statement: { Resource: unknown }) => statement.Resource,
  );
  const cluster = onlyOf(signal, "AWS::ECS::Cluster").properties.ClusterName;
  const service = onlyOf(signal, "AWS::ECS::Service").properties.ServiceName;
  assert.ok(
    resources.includes(`arn:aws:ecs:eu-north-1:${pocAccount}:service/${cluster}/${service}`),
  );
  assert.equal(container(signal).Image["Fn::Join"][1].at(-1), "/fidant-signal:live");
  assert.ok(resources.includes(`arn:aws:ecr:eu-north-1:${pocAccount}:repository/fidant-signal`));
});

test("no stack depends on or imports from another, so deploying one never deploys another", () => {
  for (const currentAccount of [dnsAccount, pocAccount]) {
    const app = new App();
    addStacks(app, {
      CDK_DEFAULT_ACCOUNT: currentAccount,
      FIDANT_DNS_ACCOUNT: dnsAccount,
      FIDANT_POC_ACCOUNT: pocAccount,
      FIDANT_RELAY_OUTPUTS: JSON.stringify(relayOutputs),
    });
    const assembly = app.synth();
    for (const stack of app.node.children.filter((child) => child instanceof Stack)) {
      assert.deepEqual(stack.dependencies, [], stack.stackName);
      const template = JSON.stringify(assembly.getStackByName(stack.stackName).template);
      assert.doesNotMatch(template, /Fn::ImportValue/, stack.stackName);
    }
  }
});

test("FidantCi deploys through the fidantci bootstrap and every other stack through the default one", () => {
  for (const currentAccount of [dnsAccount, pocAccount]) {
    const app = new App();
    addStacks(app, {
      CDK_DEFAULT_ACCOUNT: currentAccount,
      FIDANT_DNS_ACCOUNT: dnsAccount,
      FIDANT_POC_ACCOUNT: pocAccount,
      FIDANT_RELAY_OUTPUTS: JSON.stringify(relayOutputs),
    });
    const stacks = app.synth().stacks;
    assert.ok(stacks.some((stack) => stack.stackName === "FidantCi"));
    for (const stack of stacks) {
      const qualifier = stack.stackName === "FidantCi" ? "fidantci" : "hnb659fds";
      assert.match(stack.assumeRoleArn ?? "", new RegExp(`:role/cdk-${qualifier}-deploy-role-`));
      assert.match(
        stack.cloudFormationExecutionRoleArn ?? "",
        new RegExp(`:role/cdk-${qualifier}-cfn-exec-role-`),
      );
      assert.equal(
        stack.template.Parameters.BootstrapVersion.Default,
        `/cdk-bootstrap/${qualifier}/version`,
        stack.stackName,
      );
    }
  }
});

test("the certificate stacks request DNS-validated certificates, with no zone, outputs or other resources", () => {
  for (const [stackName, names] of [
    ["FidantPagesCerts", zoneNames.map((zone) => [zone, `www.${zone}`])],
    ["FidantSignalCerts", [["sto.signal.fidant.se"]]],
  ] as const) {
    const stack = stacksFor(pocAccount).find((child) => child.stackName === stackName);
    const template = Template.fromStack(stack as Stack).toJSON();
    assert.equal(template.Outputs, undefined, stackName);
    assert.deepEqual(
      Object.values(template.Resources),
      names.map(([domainName, ...others]) => ({
        Type: "AWS::CertificateManager::Certificate",
        Properties: {
          DomainName: domainName,
          ...(others.length > 0 ? { SubjectAlternativeNames: others } : {}),
          Tags: [{ Key: "Name", Value: `${stackName}/${domainName}` }],
          ValidationMethod: "DNS",
        },
      })),
    );
  }
});

const pageCertificates = Object.fromEntries(
  zoneNames.map((zone, index) => [zone, `${index}a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d`]),
);

function pagesApp(): { stack: Stack; pages: Template } {
  const stack = new PagesStack(new App(), "FidantPages", {
    env: { account: pocAccount, region: "us-east-1" },
    certificateIds: pageCertificates,
  });
  return { stack, pages: Template.fromStack(stack) };
}

function idOf(template: Template, type: string, pattern: RegExp): string {
  const ids = Object.keys(template.findResources(type)).filter((id) => pattern.test(id));
  assert.equal(ids.length, 1, `${type} ${pattern}`);
  return ids[0] ?? "";
}

function distributionArn(id: string) {
  return {
    "Fn::Join": [
      "",
      ["arn:", { Ref: "AWS::Partition" }, `:cloudfront::${pocAccount}:distribution/`, { Ref: id }],
    ],
  };
}

test("FidantPages joins fidant-poc in us-east-1 only once all three certificates are committed", () => {
  const original = certificateIds.pages;
  try {
    for (const count of [0, 2, 3]) {
      certificateIds.pages = Object.fromEntries(
        zoneNames.slice(0, count).map((zone) => [zone, pageCertificates[zone] ?? ""]),
      );
      const joined = stacksFor(pocAccount).some((child) => child.stackName === "FidantPages");
      assert.equal(joined, count === zoneNames.length, `${count} certificates`);
    }
  } finally {
    certificateIds.pages = original;
  }
  const stack = stacksFor(pocAccount).find((child) => child.stackName === "FidantPages");
  if (!zoneNames.every((zone) => certificateIds.pages[zone])) {
    assert.equal(stack, undefined);
    return;
  }
  assert.equal(stack?.region, "us-east-1");
  for (const zone of zoneNames) {
    assert.match(
      certificateIds.pages[zone] ?? "",
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  }
});

test("FidantPages holds no bucket or bucket policy, only the origin access control and per zone a function, a web ACL, a distribution and a plan", () => {
  const { stack, pages } = pagesApp();
  const types = Object.values(pages.toJSON().Resources as Record<string, { Type: string }>)
    .map((resource) => resource.Type)
    .sort();
  assert.deepEqual(types, [
    "AWS::CloudFront::Distribution",
    "AWS::CloudFront::Distribution",
    "AWS::CloudFront::Distribution",
    "AWS::CloudFront::Function",
    "AWS::CloudFront::Function",
    "AWS::CloudFront::Function",
    "AWS::CloudFront::OriginAccessControl",
    "AWS::PricingPlanManager::Subscription",
    "AWS::PricingPlanManager::Subscription",
    "AWS::PricingPlanManager::Subscription",
    "AWS::WAFv2::WebACL",
    "AWS::WAFv2::WebACL",
    "AWS::WAFv2::WebACL",
  ]);
  assert.deepEqual(stack.dependencies, []);
  assert.doesNotMatch(JSON.stringify(pages.toJSON()), /Fn::ImportValue/);
});

test("each zone and its www get a distribution with their own certificate, function and web ACL, IPv6, and no logs or error pages", () => {
  const { pages } = pagesApp();
  for (const zone of zoneNames) {
    const name =
      zone === "fidant.se" ? "FidantSe" : zone === "fidant.eu" ? "FidantEu" : "FidantOrg";
    const id = idOf(pages, "AWS::CloudFront::Distribution", new RegExp(`^${name}Distribution`));
    const config = pages.toJSON().Resources[id].Properties.DistributionConfig;
    const edge = {
      "Fn::GetAtt": [
        idOf(pages, "AWS::CloudFront::Function", new RegExp(`^${name}Function`)),
        "FunctionARN",
      ],
    };
    const site = zone === "fidant.se";
    assert.deepEqual(
      {
        ...config,
        DefaultCacheBehavior: { ...config.DefaultCacheBehavior, TargetOriginId: undefined },
        Origins: undefined,
      },
      {
        Aliases: [zone, `www.${zone}`],
        DefaultCacheBehavior: {
          AllowedMethods: ["GET", "HEAD"],
          CachePolicyId: "658327ea-f89d-4fab-a63d-7e88639e58f6",
          Compress: true,
          FunctionAssociations: [
            { EventType: "viewer-request", FunctionARN: edge },
            ...(site ? [{ EventType: "viewer-response", FunctionARN: edge }] : []),
          ],
          TargetOriginId: undefined,
          ViewerProtocolPolicy: "redirect-to-https",
        },
        ...(site && { DefaultRootObject: "pages/index.html" }),
        Enabled: true,
        HttpVersion: "http2",
        IPV6Enabled: true,
        Origins: undefined,
        ViewerCertificate: {
          AcmCertificateArn: {
            "Fn::Join": [
              "",
              [
                "arn:",
                { Ref: "AWS::Partition" },
                `:acm:us-east-1:${pocAccount}:certificate/${pageCertificates[zone]}`,
              ],
            ],
          },
          MinimumProtocolVersion: "TLSv1.2_2021",
          SslSupportMethod: "sni-only",
        },
        WebACLId: { "Fn::GetAtt": [`${name}Firewall`, "Arn"] },
      },
      zone,
    );
    if (site) {
      const access = "FidantSeDistributionOrigin1S3OriginAccessControl9AA1AE1C";
      assert.equal(onlyOf(pages, "AWS::CloudFront::OriginAccessControl").id, access);
      assert.deepEqual(config.Origins, [
        {
          DomainName: `fidant-pages-${pocAccount}-eu-north-1.s3.eu-north-1.amazonaws.com`,
          Id: config.DefaultCacheBehavior.TargetOriginId,
          OriginAccessControlId: { "Fn::GetAtt": [access, "Id"] },
          S3OriginConfig: { OriginAccessIdentity: "" },
        },
      ]);
    } else {
      assert.deepEqual(config.Origins, [
        {
          CustomOriginConfig: {
            OriginProtocolPolicy: "https-only",
            OriginSSLProtocols: ["TLSv1.2"],
          },
          DomainName: "fidant.se",
          Id: config.DefaultCacheBehavior.TargetOriginId,
        },
      ]);
    }
  }
});

test("every distribution's function runs the compacted edge file on cloudfront-js-2.0 and goes live at once", () => {
  const { pages } = pagesApp();
  const functions = Object.values(pages.findResources("AWS::CloudFront::Function"));
  assert.equal(functions.length, 3);
  for (const edge of functions) {
    assert.equal(edge.Properties.FunctionCode, edgeFunctionCode);
    assert.equal(edge.Properties.FunctionConfig.Runtime, "cloudfront-js-2.0");
    assert.equal(edge.Properties.AutoPublish, true);
    assert.equal(edge.Properties.FunctionConfig.KeyValueStoreAssociations, undefined);
  }
});

test("every web ACL is for CloudFront, allows everything, has no rules, and samples and measures nothing", () => {
  const { pages } = pagesApp();
  for (const name of ["FidantSe", "FidantEu", "FidantOrg"]) {
    assert.deepEqual(pages.toJSON().Resources[`${name}Firewall`], {
      Type: "AWS::WAFv2::WebACL",
      Properties: {
        AnalyticsConfig: { Mode: "DISABLED" },
        DefaultAction: { Allow: {} },
        Rules: [],
        Scope: "CLOUDFRONT",
        VisibilityConfig: {
          CloudWatchMetricsEnabled: false,
          MetricName: `${name}Firewall`,
          SampledRequestsEnabled: false,
        },
      },
    });
  }
});

test("each distribution and its own web ACL are on a free flat-rate plan of their own", () => {
  const { pages } = pagesApp();
  for (const name of ["FidantSe", "FidantEu", "FidantOrg"]) {
    const distribution = idOf(
      pages,
      "AWS::CloudFront::Distribution",
      new RegExp(`^${name}Distribution`),
    );
    assert.deepEqual(pages.toJSON().Resources[`${name}Plan`], {
      Type: "AWS::PricingPlanManager::Subscription",
      Properties: {
        PlanFamily: "CloudFront",
        PlanTier: "FREE",
        ResourceArns: [distributionArn(distribution), { "Fn::GetAtt": [`${name}Firewall`, "Arn"] }],
        UsageLevel: "DEFAULT",
      },
    });
  }
});

test("FidantPages outputs only the three distributions' names and the fidant.se distribution's ID", () => {
  const { pages } = pagesApp();
  const distribution = (name: string) =>
    idOf(pages, "AWS::CloudFront::Distribution", new RegExp(`^${name}Distribution`));
  assert.deepEqual(pages.toJSON().Outputs, {
    ...Object.fromEntries(
      ["FidantSe", "FidantEu", "FidantOrg"].map((name) => [
        `${name}DistributionName`,
        { Value: { "Fn::GetAtt": [distribution(name), "DomainName"] } },
      ]),
    ),
    SiteDistributionId: { Value: { Ref: distribution("FidantSe") } },
  });
});

function pagesBucketTemplate(): Template {
  const stack = stacksFor(pocAccount).find((child) => child.stackName === "FidantPagesBucket");
  return Template.fromStack(stack as Stack);
}

test("FidantPagesBucket holds only a private, versioned, encrypted, kept bucket that logs nothing, and its policy", () => {
  const template = pagesBucketTemplate();
  const types = Object.values(template.toJSON().Resources as Record<string, { Type: string }>)
    .map((resource) => resource.Type)
    .sort();
  assert.deepEqual(types, ["AWS::S3::Bucket", "AWS::S3::BucketPolicy"]);
  assert.equal(template.toJSON().Outputs, undefined);
  assert.deepEqual(onlyOf(template, "AWS::S3::Bucket").properties, {
    BucketEncryption: {
      ServerSideEncryptionConfiguration: [
        { ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } },
      ],
    },
    BucketName: `fidant-pages-${pocAccount}-eu-north-1`,
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
    VersioningConfiguration: { Status: "Enabled" },
  });
  template.hasResource("AWS::S3::Bucket", {
    DeletionPolicy: "RetainExceptOnCreate",
    UpdateReplacePolicy: "Retain",
  });
});

test("only the fidant.se distribution may read FidantPagesBucket's bucket, over TLS, and its policy grants nothing else", () => {
  const template = pagesBucketTemplate();
  const id = onlyOf(template, "AWS::S3::Bucket").id;
  const bucket = { "Fn::GetAtt": [id, "Arn"] };
  const objects = { "Fn::Join": ["", [bucket, "/*"]] };
  const policy = onlyOf(template, "AWS::S3::BucketPolicy").properties;
  assert.deepEqual(policy.Bucket, { Ref: id });
  assert.deepEqual(policy.PolicyDocument.Statement, [
    {
      Action: "s3:*",
      Condition: { Bool: { "aws:SecureTransport": "false" } },
      Effect: "Deny",
      Principal: { AWS: "*" },
      Resource: [bucket, objects],
    },
    {
      Action: ["s3:GetObject", "s3:ListBucket"],
      Condition: {
        StringEquals: {
          "AWS:SourceArn": {
            "Fn::Join": [
              "",
              [
                "arn:",
                { Ref: "AWS::Partition" },
                ":cloudfront::",
                { Ref: "AWS::AccountId" },
                `:distribution/${siteDistributionId}`,
              ],
            ],
          },
        },
      },
      Effect: "Allow",
      Principal: { Service: "cloudfront.amazonaws.com" },
      Resource: [objects, bucket],
    },
  ]);
});

test("the committed config names the fidant.se distribution by an ID of CloudFront's form", () => {
  assert.match(siteDistributionId, /^E[0-9A-Z]{12,14}$/);
});

function ciTemplate(currentAccount: string): Template {
  const stack = stacksFor(currentAccount).find((child) => child.stackName === "FidantCi");
  return Template.fromStack(stack as Stack);
}

function roleNamed(ci: Template, roleName: string) {
  const [role, ...others] = Object.entries(
    ci.findResources("AWS::IAM::Role", { Properties: { RoleName: roleName } }),
  );
  assert.ok(role && others.length === 0, roleName);
  return role;
}

function roleStatements(ci: Template, roleId: string) {
  const policies = Object.values(ci.findResources("AWS::IAM::Policy")).filter((policy) =>
    policy.Properties.Roles.some((role: { Ref: string }) => role.Ref === roleId),
  );
  assert.equal(policies.length, 1, roleId);
  assert.deepEqual(policies[0]?.Properties.Roles, [{ Ref: roleId }]);
  return policies[0]?.Properties.PolicyDocument.Statement;
}

test("only this repository's production environment can assume the CI role", () => {
  for (const [currentAccount, roles] of [
    [dnsAccount, 1],
    [pocAccount, 2],
  ] as const) {
    const ci = ciTemplate(currentAccount);
    ci.resourceCountIs("AWS::IAM::Role", roles);
    ci.hasResourceProperties("AWS::IAM::OIDCProvider", {
      Url: "https://token.actions.githubusercontent.com",
      ClientIdList: ["sts.amazonaws.com"],
    });
    const [providerId] = Object.keys(ci.findResources("AWS::IAM::OIDCProvider"));
    const [, role] = roleNamed(ci, "fidant-ci-deploy");
    assert.deepEqual(role.Properties.AssumeRolePolicyDocument.Statement, [
      {
        Action: "sts:AssumeRoleWithWebIdentity",
        Effect: "Allow",
        Principal: { Federated: { Ref: providerId } },
        Condition: {
          StringEquals: {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub":
              "repo:fidant-labs@360211033/fidant@1468787132:environment:production",
          },
        },
      },
    ]);
  }
});

test("the CI role may assume exactly the roles that deploy and publish every stack CI deploys, which leaves out FidantCi and the certificate stacks, and needs no image or lookup", () => {
  for (const currentAccount of [dnsAccount, pocAccount]) {
    const app = new App();
    addStacks(app, {
      CDK_DEFAULT_ACCOUNT: currentAccount,
      FIDANT_DNS_ACCOUNT: dnsAccount,
      FIDANT_POC_ACCOUNT: pocAccount,
      FIDANT_RELAY_OUTPUTS: JSON.stringify(relayOutputs),
    });
    const assembly = app.synth();
    assert.equal(assembly.manifest.missing, undefined);
    const used: string[] = [];
    for (const stack of assembly.stacks.filter(
      ({ stackName }) => !["FidantCi", "FidantPagesCerts", "FidantSignalCerts"].includes(stackName),
    )) {
      used.push(stack.assumeRoleArn ?? "");
      for (const assets of stack.dependencies.filter(
        ({ manifest }) => manifest.type === "cdk:asset-manifest",
      )) {
        const { file } = assets.manifest.properties as { file: string };
        const manifest = JSON.parse(readFileSync(join(assembly.directory, file), "utf8"));
        assert.deepEqual(manifest.dockerImages ?? {}, {}, stack.stackName);
        for (const asset of Object.values<{
          destinations: Record<string, { assumeRoleArn: string }>;
        }>(manifest.files)) {
          for (const destination of Object.values(asset.destinations)) {
            used.push(destination.assumeRoleArn);
          }
        }
      }
    }
    const ci = Template.fromJSON(assembly.getStackByName("FidantCi").template);
    const [roleId, role] = roleNamed(ci, "fidant-ci-deploy");
    assert.equal(role.Properties.ManagedPolicyArns, undefined);
    assert.equal(role.Properties.Policies, undefined);
    assert.deepEqual(
      roleStatements(ci, roleId).map((statement: { Resource: string | string[] }) => ({
        ...statement,
        Resource: [statement.Resource].flat().sort(),
      })),
      [
        {
          Action: "sts:AssumeRole",
          Effect: "Allow",
          Resource: [
            ...new Set(used.map((arn) => arn.replace(/\$\{AWS::Partition\}/, "aws"))),
          ].sort(),
        },
      ],
      currentAccount,
    );
  }
});

test("FidantCi in each account holds the deploy boundary, attached to nothing, the same in both apart from the account, within IAM's size limit", () => {
  const boundary = `arn:aws:iam::${pocAccount}:policy/fidant-deploy-boundary`;
  const expected = {
    Description: "",
    ManagedPolicyName: "fidant-deploy-boundary",
    Path: "/",
    PolicyDocument: {
      Version: "2012-10-17",
      Statement: [
        { Action: "*", Effect: "Allow", Resource: "*" },
        {
          Action: [
            "iam:CreateRole",
            "iam:CreateUser",
            "iam:PutRolePolicy",
            "iam:AttachRolePolicy",
            "iam:DetachRolePolicy",
            "iam:DeleteRolePolicy",
            "iam:PutUserPolicy",
            "iam:AttachUserPolicy",
            "iam:DetachUserPolicy",
            "iam:DeleteUserPolicy",
            "iam:PutRolePermissionsBoundary",
            "iam:PutUserPermissionsBoundary",
            "iam:UpdateAssumeRolePolicy",
            "iam:UpdateRole",
            "iam:UpdateRoleDescription",
            "iam:DeleteRole",
          ],
          Condition: { StringNotEquals: { "iam:PermissionsBoundary": boundary } },
          Effect: "Deny",
          Resource: "*",
        },
        {
          Action: ["iam:DeleteRolePermissionsBoundary", "iam:DeleteUserPermissionsBoundary"],
          Effect: "Deny",
          Resource: "*",
        },
        {
          Action: [
            "iam:CreatePolicyVersion",
            "iam:DeletePolicy",
            "iam:DeletePolicyVersion",
            "iam:SetDefaultPolicyVersion",
          ],
          Effect: "Deny",
          Resource: boundary,
        },
        {
          NotAction: ["iam:Get*", "iam:List*", "iam:PassRole"],
          Effect: "Deny",
          Resource: [
            `arn:aws:iam::${pocAccount}:role/fidant-*`,
            `arn:aws:iam::${pocAccount}:role/cdk-*`,
            `arn:aws:iam::${pocAccount}:role/OrganizationAccountAccessRole`,
            `arn:aws:iam::${pocAccount}:role/aws-reserved/*`,
          ],
        },
        {
          Action: ["iam:PassRole", "s3:*", "ecr:*", "ssm:*"],
          Effect: "Deny",
          Resource: [
            `arn:aws:iam::${pocAccount}:role/cdk-fidantci-*`,
            "arn:aws:s3:::cdk-fidantci-*",
            `arn:aws:ecr:*:${pocAccount}:repository/cdk-fidantci-*`,
            `arn:aws:ssm:*:${pocAccount}:parameter/cdk-bootstrap/fidantci/*`,
          ],
        },
        {
          NotAction: [
            "cloudformation:Describe*",
            "cloudformation:Get*",
            "cloudformation:List*",
            "cloudformation:Detect*",
          ],
          Effect: "Deny",
          Resource: [
            `arn:aws:cloudformation:*:${pocAccount}:stack/FidantCi/*`,
            `arn:aws:cloudformation:*:${pocAccount}:stack/CDKToolkit/*`,
            `arn:aws:cloudformation:*:${pocAccount}:stack/CDKToolkitFidantCi/*`,
          ],
        },
        {
          Action: ["cloudformation:CreateStackRefactor", "cloudformation:ExecuteStackRefactor"],
          Effect: "Deny",
          Resource: "*",
        },
        {
          Action: [
            "iam:CreateAccessKey",
            "iam:CreateLoginProfile",
            "iam:UpdateLoginProfile",
            "iam:CreateServiceSpecificCredential",
            "iam:ResetServiceSpecificCredential",
            "iam:UploadSSHPublicKey",
            "iam:UploadSigningCertificate",
            "iam:UpdateAccessKey",
            "iam:UpdateServiceSpecificCredential",
            "iam:UpdateSSHPublicKey",
            "iam:UpdateSigningCertificate",
          ],
          Effect: "Deny",
          Resource: "*",
        },
        {
          Action: [
            "organizations:*",
            "account:CloseAccount",
            "account:ReopenAccount",
            "account:PutAlternateContact",
            "account:DeleteAlternateContact",
            "account:PutContactInformation",
            "account:PutAccountName",
            "account:EnableRegion",
            "account:DisableRegion",
            "account:StartPrimaryEmailUpdate",
            "account:AcceptPrimaryEmailUpdate",
            "iam:CreateAccountAlias",
            "iam:DeleteAccountAlias",
            "iam:UpdateAccountPasswordPolicy",
            "iam:DeleteAccountPasswordPolicy",
            "iam:UpdateAccountEmailAddress",
            "iam:UpdateAccountName",
            "iam:PutAccountProperties",
          ],
          Effect: "Deny",
          Resource: "*",
        },
        {
          Action: [
            "iam:*OpenIDConnectProvider*",
            "iam:*SAMLProvider*",
            "rolesanywhere:*",
            "cognito-identity:*",
            "iot:CreateRoleAlias",
            "iot:UpdateRoleAlias",
            "transfer:*",
          ],
          Effect: "Deny",
          Resource: "*",
        },
        {
          Action: "s3:*",
          Effect: "Deny",
          Resource: [
            `arn:aws:s3:*:${pocAccount}:accesspoint/*`,
            `arn:aws:s3::${pocAccount}:accesspoint/*`,
            `arn:aws:s3-object-lambda:*:${pocAccount}:accesspoint/*`,
          ],
        },
        {
          Action: [
            "lightsail:GetInstanceAccessDetails",
            "lightsail:DownloadDefaultKeyPair",
            "lightsail:CreateInstanceSnapshot",
            "lightsail:CreateDiskSnapshot",
            "lightsail:CreateInstancesFromSnapshot",
            "lightsail:CreateDiskFromSnapshot",
            "lightsail:CopySnapshot",
            "lightsail:ExportSnapshot",
          ],
          Effect: "Deny",
          Resource: "*",
        },
      ],
    },
  };
  const [poc, dns] = [pocAccount, dnsAccount].map((currentAccount) => {
    const policies = Object.values(
      ciTemplate(currentAccount).findResources("AWS::IAM::ManagedPolicy"),
    );
    assert.equal(policies.length, 1, currentAccount);
    return policies[0]?.Properties;
  });
  assert.deepEqual(poc, expected);
  assert.deepEqual(dns, JSON.parse(JSON.stringify(poc).replaceAll(pocAccount, dnsAccount)));
  for (const properties of [poc, dns]) {
    assert.ok(JSON.stringify(properties.PolicyDocument).length <= 6144);
  }
});

test("every role and user in every stack but FidantCi carries the deploy boundary, and FidantCi's roles carry none", () => {
  for (const currentAccount of [dnsAccount, pocAccount]) {
    const app = new App();
    addStacks(app, {
      CDK_DEFAULT_ACCOUNT: currentAccount,
      FIDANT_DNS_ACCOUNT: dnsAccount,
      FIDANT_POC_ACCOUNT: pocAccount,
      FIDANT_RELAY_OUTPUTS: JSON.stringify(relayOutputs),
    });
    const counts = { bounded: 0, unbounded: 0 };
    for (const stack of app.synth().stacks) {
      const ci = stack.stackName === "FidantCi";
      const resources = Object.entries(
        stack.template.Resources as Record<
          string,
          { Type: string; Properties: { PermissionsBoundary?: unknown } }
        >,
      ).filter(([, { Type }]) => Type === "AWS::IAM::Role" || Type === "AWS::IAM::User");
      for (const [id, { Properties }] of resources) {
        assert.equal(
          Properties.PermissionsBoundary,
          ci ? undefined : `arn:aws:iam::${currentAccount}:policy/fidant-deploy-boundary`,
          `${stack.stackName} ${id}`,
        );
        counts[ci ? "unbounded" : "bounded"]++;
      }
    }
    assert.ok(counts.unbounded > 0, currentAccount);
    if (currentAccount === pocAccount) {
      assert.ok(counts.bounded > 0);
    }
  }
});

test("only a job of release-jobs.yml on main, in the app environment, can assume the release role, which only fidant-poc has", () => {
  assert.doesNotMatch(JSON.stringify(ciTemplate(dnsAccount).toJSON()), /fidant-release|:app"/);
  const ci = ciTemplate(pocAccount);
  ci.resourceCountIs("AWS::IAM::ManagedPolicy", 1);
  const [providerId] = Object.keys(ci.findResources("AWS::IAM::OIDCProvider"));
  const [, role] = roleNamed(ci, "fidant-release");
  assert.deepEqual(role.Properties, {
    RoleName: "fidant-release",
    MaxSessionDuration: 7200,
    AssumeRolePolicyDocument: {
      Version: "2012-10-17",
      Statement: [
        {
          Action: "sts:AssumeRoleWithWebIdentity",
          Effect: "Allow",
          Principal: { Federated: { Ref: providerId } },
          Condition: {
            StringEquals: {
              "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
              "token.actions.githubusercontent.com:sub":
                "repo:fidant-labs@360211033/fidant@1468787132:environment:app",
              "token.actions.githubusercontent.com:job_workflow_ref":
                "fidant-labs/fidant/.github/workflows/release-jobs.yml@refs/heads/main",
            },
          },
        },
      ],
    },
  });
});

test("the release role may only push the one image, move its tags, restart the one service without a new task definition, network, Service Connect or exec, write the Stockholm pages bucket, invalidate the fidant.se distribution and read the signaling and pages stacks' status", () => {
  const ci = ciTemplate(pocAccount);
  const [roleId] = roleNamed(ci, "fidant-release");
  assert.deepEqual(roleStatements(ci, roleId), [
    { Action: "ecr:GetAuthorizationToken", Effect: "Allow", Resource: "*" },
    {
      Action: [
        "ecr:BatchCheckLayerAvailability",
        "ecr:InitiateLayerUpload",
        "ecr:UploadLayerPart",
        "ecr:CompleteLayerUpload",
        "ecr:PutImage",
        "ecr:BatchGetImage",
      ],
      Effect: "Allow",
      Resource: `arn:aws:ecr:eu-north-1:${pocAccount}:repository/fidant-signal`,
    },
    {
      Action: "ecs:DescribeServices",
      Effect: "Allow",
      Resource: `arn:aws:ecs:eu-north-1:${pocAccount}:service/fidant/fidant-signal`,
    },
    {
      Action: "ecs:UpdateService",
      Effect: "Allow",
      Resource: `arn:aws:ecs:eu-north-1:${pocAccount}:service/fidant/fidant-signal`,
      Condition: {
        Null: { "ecs:subnet": "true", "ecs:task-definition": "true" },
        StringNotEquals: { "ecs:enable-service-connect": "true" },
      },
    },
    {
      Action: "ecs:UpdateService",
      Effect: "Deny",
      Resource: "*",
      Condition: { StringEquals: { "ecs:enable-execute-command": "true" } },
    },
    {
      Action: "s3:PutObject",
      Effect: "Allow",
      Resource: `arn:aws:s3:::fidant-pages-${pocAccount}-eu-north-1/*`,
      Condition: { StringEquals: { "s3:ResourceAccount": pocAccount } },
    },
    {
      Action: ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"],
      Effect: "Allow",
      Resource: `arn:aws:cloudfront::${pocAccount}:distribution/${siteDistributionId}`,
    },
    {
      Action: "cloudformation:DescribeStacks",
      Effect: "Allow",
      Resource: [
        `arn:aws:cloudformation:eu-north-1:${pocAccount}:stack/FidantSignal/*`,
        `arn:aws:cloudformation:us-east-1:${pocAccount}:stack/FidantPages/*`,
        `arn:aws:cloudformation:eu-north-1:${pocAccount}:stack/FidantPagesBucket/*`,
      ],
    },
  ]);
});

test("any other account gets no stacks", () => {
  assert.throws(() => stacksFor(account), /neither FIDANT_DNS_ACCOUNT nor FIDANT_POC_ACCOUNT/);
  assert.throws(() => stacksFor(undefined), /aws sso login/);
  assert.throws(
    () => addStacks(new App(), { CDK_DEFAULT_ACCOUNT: dnsAccount }),
    /FIDANT_DNS_ACCOUNT and FIDANT_POC_ACCOUNT/,
  );
});

const recordSet = "AWS::Route53::RecordSet";
const committed = Template.fromStack(stacksFor(dnsAccount)[0] as Stack);

test("the committed config names one distribution per zone, copied from FidantPages' outputs", () => {
  assert.deepEqual(Object.keys(pageTargets).sort(), [...zoneNames].sort());
  for (const zoneName of zoneNames) {
    assert.match(pageTargets[zoneName] ?? "", /^d[a-z0-9]+\.cloudfront\.net$/, zoneName);
  }
  assert.equal(new Set(Object.values(pageTargets)).size, zoneNames.length);
});

test("the committed config points every site name at its zone's distribution over IPv4 and IPv6, and nothing at the old app box", () => {
  for (const zoneName of zoneNames) {
    for (const name of [zoneName, `www.${zoneName}`]) {
      for (const type of ["A", "AAAA"]) {
        committed.hasResourceProperties(recordSet, {
          Name: `${name}.`,
          Type: type,
          AliasTarget: { DNSName: pageTargets[zoneName], HostedZoneId: "Z2FDTNDATAQYW2" },
          ResourceRecords: Match.absent(),
          TTL: Match.absent(),
        });
      }
    }
  }
  assert.doesNotMatch(JSON.stringify(committed.toJSON()), /16\.192\.25\.20/);
  committed.hasResourceProperties(recordSet, {
    Name: "sto.relay.fidant.se.",
    Type: "A",
    TTL: "1800",
  });
});

test("FidantApp's only box is the Stockholm relay box", () => {
  const box = appBox();
  assert.equal(Object.keys(box.findResources("AWS::Lightsail::Instance")).length, 1);
  assert.equal(Object.keys(box.findResources("AWS::Lightsail::StaticIp")).length, 1);
  assert.doesNotMatch(JSON.stringify(box.toJSON()), /fidant-app/);
  const [, relay] = instanceNamed(box, "^fidant-relay-sto-[0-9a-f]{8}$");
  const atCreate = {
    availabilityZone: "eu-north-1a",
    blueprintId: "ubuntu_24_04",
    bundleId: "micro_3_0",
    keyPairName: "fidant-relay-sto-key",
    userData: renderRelayUserData({ id: "sto" }),
  };
  assert.equal(relay.Properties.UserData, atCreate.userData);
  assert.equal(
    relay.Properties.InstanceName,
    `fidant-relay-sto-${createHash("sha256").update(JSON.stringify(atCreate)).digest("hex").slice(0, 8)}`,
  );
  assert.equal(relay.Properties.BundleId, atCreate.bundleId);
  assert.equal(relay.Properties.BlueprintId, atCreate.blueprintId);
  assert.equal(relay.Properties.AvailabilityZone, atCreate.availabilityZone);
  assert.equal(relay.Properties.KeyPairName, atCreate.keyPairName);
  assert.deepEqual(relay.Properties.Networking.Ports, [
    { Protocol: "tcp", FromPort: 22, ToPort: 22, CidrListAliases: ["lightsail-connect"] },
    { Protocol: "tcp", FromPort: 80, ToPort: 80, Cidrs: ["0.0.0.0/0"], Ipv6Cidrs: ["::/0"] },
    { Protocol: "tcp", FromPort: 443, ToPort: 443, Cidrs: ["0.0.0.0/0"], Ipv6Cidrs: ["::/0"] },
    { Protocol: "udp", FromPort: 3478, ToPort: 3478, Cidrs: ["0.0.0.0/0"], Ipv6Cidrs: ["::/0"] },
    { Protocol: "udp", FromPort: 49152, ToPort: 65535, Cidrs: ["0.0.0.0/0"], Ipv6Cidrs: ["::/0"] },
  ]);
});

test("the relay box's static IP is retained, attached to it, and output as RelayStoIp", () => {
  const box = appBox();
  const [relayId] = instanceNamed(box, "^fidant-relay-sto-");
  const ips = Object.keys(
    box.findResources("AWS::Lightsail::StaticIp", {
      DeletionPolicy: "Retain",
      Properties: { StaticIpName: "fidant-relay-sto-ip", AttachedTo: { Ref: relayId } },
    }),
  );
  assert.equal(ips.length, 1);
  assert.deepEqual(box.toJSON().Outputs.RelayStoIp, {
    Value: { "Fn::GetAtt": [ips[0], "IpAddress"] },
  });
});

test("relay user data sets the relay's inputs, carries no secret and fits Lightsail's limit", () => {
  const userData = renderRelayUserData({ id: "sto" });
  const script = readFileSync(new URL("../relay/install.sh", import.meta.url), "utf8");
  assert.match(
    userData,
    /^#!\/bin\/sh\nRELAY_ID=sto\nRELAY_NAME=sto\.relay\.fidant\.se\nAPP_URL=https:\/\/sto\.signal\.fidant\.se\nexport RELAY_ID RELAY_NAME APP_URL\n/,
  );
  const digest = createHash("sha256").update(script).digest("hex").slice(0, 16);
  assert.ok(userData.includes(`\n# install.sh ${digest}\n`), "a comment's change replaces the box");
  const code = script.replace(/^[ \t]*#(?!!).*\n/gm, "");
  assert.ok(userData.endsWith(code.slice(code.indexOf("\n"))));
  assert.match(script, /--data-binary @-/);
  assert.match(script, /--proto =https/);
  assert.match(script, /openssl dgst -sha256 -sign \/etc\/fidant-relay\/tls\/turn\.key/);
  assert.doesNotMatch(userData, /static-auth-secret=|BEGIN [A-Z ]*PRIVATE KEY/);
  assert.equal(spawnSync("/bin/sh", ["-n"], { input: userData }).status, 0);
  // The largest that Lightsail has taken. It refused 15,478 bytes as over 16 KB.
  assert.ok(Buffer.byteLength(userData) <= 14_065);
});

test("the relay's coturn keeps its hardening and peer denials, and no static secret", () => {
  const deny = (lines: string[]) => lines.filter((line) => line.startsWith("denied-peer-ip="));
  const userData = renderRelayUserData({ id: "sto" });
  const start = userData.indexOf('\ncat >>"$tmp" <<EOF\n');
  assert.ok(start > 0);
  const relay = userData.slice(start, userData.indexOf("\nEOF\n", start)).split("\n").slice(2);
  const denials = [
    "denied-peer-ip=0.0.0.0-0.255.255.255",
    "denied-peer-ip=10.0.0.0-10.255.255.255",
    "denied-peer-ip=100.64.0.0-100.127.255.255",
    "denied-peer-ip=127.0.0.0-127.255.255.255",
    "denied-peer-ip=169.254.0.0-169.254.255.255",
    "denied-peer-ip=172.16.0.0-172.31.255.255",
    "denied-peer-ip=192.168.0.0-192.168.255.255",
    "denied-peer-ip=::1",
    "denied-peer-ip=::ffff:0.0.0.0-::ffff:255.255.255.255",
    "denied-peer-ip=64:ff9b::-64:ff9b::ffff:ffff",
    "denied-peer-ip=2002::-2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
    "denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
    "denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff",
  ];
  assert.deepEqual(deny(relay), denials);
  const hardening = [
    "min-port=49152",
    "max-port=65535",
    "use-auth-secret",
    "total-quota=200",
    "max-allocate-lifetime=600",
    "no-dtls",
    "no-cli",
    "no-multicast-peers",
    "no-tcp-relay",
    "no-stdout-log",
    "simple-log",
    ...denials,
  ];
  const siteSpecific =
    /^(#|$|listening-port=|tls-listening-port=|userdb=|relay-ip=|realm=|cert=|pkey=)/;
  const shared = relay.filter((line) => !siteSpecific.test(line));
  assert.deepEqual([...shared].sort(), [...hardening].sort());
  assert.ok(!relay.some((line) => line.startsWith("static-auth-secret")));
});

test("the relay's coturn logs to /dev/null unless fidant-relay-log, which ends within 7 days, runs", () => {
  const script = readFileSync(new URL("../relay/install.sh", import.meta.url), "utf8");
  const file = (path: string) => {
    const start = script.indexOf(`\ncat >${path} <<'EOF'\n`);
    assert.ok(start > 0, path);
    return script.slice(start, script.indexOf("\nEOF\n", start)).split("\n").slice(2);
  };
  assert.deepEqual(file("/etc/systemd/system/coturn.service.d/log.conf"), [
    "[Service]",
    "Environment=RELAY_LOG=--log-file=/dev/null",
    "EnvironmentFile=-/run/fidant-relay-log/on",
    "ExecStart=",
    "ExecStart=/usr/bin/turnserver -c /etc/turnserver.conf --pidfile= $RELAY_LOG",
    "ReadOnlyPaths=/tmp /var/tmp",
    "StandardOutput=null",
  ]);
  assert.deepEqual(file("/etc/systemd/system/fidant-relay-log.service"), [
    "[Unit]",
    "Description=Log the relay's traffic for 6 days, then delete the log",
    "",
    "[Service]",
    "TimeoutSec=5min",
    "ExecStartPre=/usr/bin/mount -t tmpfs -o X-mount.mkdir,size=64m,mode=750,gid=turnserver tmpfs /run/fidant-relay-log",
    "ExecStartPre=/usr/bin/install -m 660 -g turnserver /dev/null /run/fidant-relay-log/turn.log",
    `ExecStartPre=/bin/sh -c 'echo "RELAY_LOG=--verbose --new-log-timestamp --log-file=/run/fidant-relay-log/turn.log" >/run/fidant-relay-log/on'`,
    "ExecStartPre=-/usr/bin/systemctl try-restart coturn",
    "ExecStart=/usr/bin/sleep 6d",
    "ExecStopPost=-/usr/bin/rm -f /run/fidant-relay-log/on",
    "ExecStopPost=-/usr/bin/systemctl try-restart coturn",
    "ExecStopPost=-/usr/bin/truncate -c -s 0 /run/fidant-relay-log/turn.log",
    "ExecStopPost=-/usr/bin/umount -l /run/fidant-relay-log",
    "ExecStopPost=-/usr/bin/systemctl --no-block stop fidant-relay-log",
  ]);
});

test("the relay's writers name their temp files with mktemp, never a fixed name", () => {
  const userData = renderRelayUserData({ id: "sto" });
  assert.doesNotMatch(
    userData,
    /(turnserver\.conf|\$conf|\.key|\.crt|\.pub)\.(?!XXXXXX)[A-Za-z]|\.new\b/,
  );
});

test("the relay's scripts that handle a secret or a key run with set -eu and never trace", () => {
  const script = readFileSync(new URL("../relay/install.sh", import.meta.url), "utf8");
  // A script run as its own process doesn't inherit the install's -x, so only its own set or
  // a shell started with -x traces it. Only options right after the shell's name count, so
  // `sh -c 'tar -xf a'` passes.
  const setTrace = /\bset\b[^\n;]*[\s"']-[A-Za-z]*x|xtrace/;
  const shTrace = /\b(?:ba|da)?sh\b(?:\s+-[A-Za-z]+)*\s+["']?-[A-Za-z]*x/;
  for (const line of ["set -x", "set -Cx", 'set "-x"', "set -eu -x", "set -o xtrace"]) {
    assert.match(line, setTrace);
  }
  for (const line of ["set -eu", "set -C", "set +x", "unset -x", "set -e; tar -xf a"]) {
    assert.doesNotMatch(line, setTrace);
  }
  for (const line of ["sh -x script", "/bin/sh -eux script", 'sh -e "-x" script', "bash -x a"]) {
    assert.match(line, shTrace);
  }
  for (const line of ["sh -c 'true'", "sh -c 'tar -xf a'", "ssh -x host", "#!/bin/sh\nset -eux"]) {
    assert.doesNotMatch(line, shTrace);
  }
  assert.doesNotMatch(script, shTrace);
  for (const name of [
    "fidant-relay-apply-secret",
    "fidant-relay-secret",
    "fidant-relay-cert-installed",
  ]) {
    const start = script.indexOf(`\ncat >/usr/local/bin/${name} <<'EOF'\n`);
    assert.ok(start > 0, name);
    const body = script.slice(
      script.indexOf("\n", start + 1) + 1,
      script.indexOf("\nEOF\n", start),
    );
    assert.match(body, /^#!\/bin\/sh\nset -eu\n/, name);
    assert.doesNotMatch(body, setTrace, name);
  }
});

// Changing this name rebuilds the relay box.
test("the relay box keeps its name", () => {
  const [, relay] = instanceNamed(appBox(), "^fidant-relay-sto-");
  assert.equal(relay.Properties.InstanceName, "fidant-relay-sto-67b56fc3");
});

test("the relay box waits for its key pair, which FidantApp's key pair function makes under fidant-relay-sto-key", () => {
  const box = appBox();
  const keyPair = onlyId(box, "Custom::RelayKeyPair");
  const fn = onlyId(box, "AWS::Lambda::Function", /^RelayKeyPair/);
  assert.deepEqual(box.findResources("Custom::RelayKeyPair")[keyPair], {
    Type: "Custom::RelayKeyPair",
    Properties: {
      ServiceToken: { "Fn::GetAtt": [fn, "Arn"] },
      ServiceTimeout: "300",
      KeyPairName: "fidant-relay-sto-key",
    },
    UpdateReplacePolicy: "Delete",
    DeletionPolicy: "Delete",
  });
  const [, relay] = instanceNamed(box, "^fidant-relay-sto-");
  assert.equal(relay.Properties.KeyPairName, "fidant-relay-sto-key");
  assert.deepEqual(relay.DependsOn, [keyPair]);
});

test("the key pair function may only get, import and delete Lightsail key pairs in its Region, and write its own log group", () => {
  const box = appBox();
  const fn = onlyId(box, "AWS::Lambda::Function", /^RelayKeyPair/);
  const properties = box.findResources("AWS::Lambda::Function")[fn]?.Properties;
  assert.equal(properties.Runtime, "nodejs24.x");
  assert.equal(properties.Handler, "index.handler");
  assert.equal(properties.Timeout, 120);
  assert.equal(properties.Environment, undefined);
  const logGroup = properties.LoggingConfig.LogGroup.Ref;
  assert.ok(logGroup.startsWith("RelayKeyPairLogs"));
  assert.equal(box.findResources("AWS::Logs::LogGroup")[logGroup]?.Properties.RetentionInDays, 30);
  assert.equal(
    Object.values(box.findResources("AWS::Lambda::Function")).filter(
      (other) => other.Properties.LoggingConfig?.LogGroup.Ref === logGroup,
    ).length,
    1,
  );
  box.hasResourceProperties("AWS::Lambda::EventInvokeConfig", {
    FunctionName: { Ref: fn },
    MaximumRetryAttempts: 0,
  });
  const role = properties.Role["Fn::GetAtt"][0];
  assert.deepEqual(box.findResources("AWS::IAM::Role")[role]?.Properties.ManagedPolicyArns, [
    {
      "Fn::Join": [
        "",
        [
          "arn:",
          { Ref: "AWS::Partition" },
          ":iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
        ],
      ],
    },
  ]);
  assert.deepEqual(
    Object.values(box.findResources("AWS::IAM::Policy"))
      .filter((policy) => policy.Properties.Roles?.some((ref: { Ref: string }) => ref.Ref === role))
      .flatMap((policy) => policy.Properties.PolicyDocument.Statement),
    [
      {
        Action: ["lightsail:GetKeyPair", "lightsail:ImportKeyPair"],
        Effect: "Allow",
        Resource: "*",
      },
      {
        Action: "lightsail:DeleteKeyPair",
        Effect: "Allow",
        Resource: {
          "Fn::Join": [
            "",
            ["arn:", { Ref: "AWS::Partition" }, `:lightsail:eu-north-1:${pocAccount}:KeyPair/*`],
          ],
        },
      },
    ],
  );
});

test("the committed config signs notify.fidant.se's SES mail with three DKIM keys", () => {
  const dkim = Object.values(committed.findResources(recordSet)).filter((r) =>
    String(r.Properties.Name).endsWith("._domainkey.notify.fidant.se."),
  );
  assert.equal(dkim.length, 3);
  for (const record of dkim) {
    assert.equal(record.Properties.Type, "CNAME");
    const [token] = String(record.Properties.Name).split(".");
    assert.match(token ?? "", /^[a-z0-9]{32}$/);
    assert.deepEqual(record.Properties.ResourceRecords, [`${token}.dkim.amazonses.com.`]);
  }
});

test("the committed config signs relay.fidant.se's SES identity with three DKIM keys", () => {
  const dkim = Object.values(committed.findResources(recordSet)).filter((r) =>
    String(r.Properties.Name).endsWith("._domainkey.relay.fidant.se."),
  );
  assert.equal(dkim.length, 3);
  for (const record of dkim) {
    assert.equal(record.Properties.Type, "CNAME");
    assert.deepEqual(record.Properties.HostedZoneId, zoneRef("fidant.se"));
    const [token] = String(record.Properties.Name).split(".");
    assert.match(token ?? "", /^[a-z0-9]{32}$/);
    assert.deepEqual(record.Properties.ResourceRecords, [`${token}.dkim.amazonses.com.`]);
  }
});

test("the committed config keeps fidant.se's Proton mail records", () => {
  for (const value of [
    '^"protonmail-verification=[0-9a-f]{40}"$',
    '^"v=spf1 include:_spf\\.protonmail\\.ch [~-]all"$',
  ]) {
    committed.hasResourceProperties(recordSet, {
      Name: "fidant.se.",
      Type: "TXT",
      ResourceRecords: Match.arrayWith([Match.stringLikeRegexp(value)]),
    });
  }
  committed.hasResourceProperties(recordSet, {
    Name: "fidant.se.",
    Type: "MX",
    ResourceRecords: ["10 mail.protonmail.ch", "20 mailsec.protonmail.ch"],
  });
  for (const key of ["protonmail", "protonmail2", "protonmail3"]) {
    committed.hasResourceProperties(recordSet, {
      Name: `${key}._domainkey.fidant.se.`,
      Type: "CNAME",
      ResourceRecords: [
        Match.stringLikeRegexp(`^${key}\\.domainkey\\.[a-z0-9]+\\.domains\\.proton\\.ch\\.$`),
      ],
    });
  }
  committed.hasResourceProperties(recordSet, {
    Name: "_dmarc.fidant.se.",
    Type: "TXT",
    ResourceRecords: [Match.stringLikeRegexp('^"v=DMARC1; p=reject[;"]')],
  });
});

test("the committed config keeps fidant.se verified in Google Search Console", () => {
  committed.hasResourceProperties(recordSet, {
    Name: "fidant.se.",
    Type: "TXT",
    ResourceRecords: Match.arrayWith([
      Match.stringLikeRegexp('^"google-site-verification=[A-Za-z0-9_-]{43}"$'),
    ]),
  });
});

test("the committed config keeps fidant.se verified for the fidant-labs GitHub organization", () => {
  committed.hasResourceProperties(recordSet, {
    Name: "_gh-fidant-labs-o.fidant.se.",
    Type: "TXT",
    ResourceRecords: ['"3dce6713e2"'],
  });
});

test("the hosted zones survive the stack being deleted", () => {
  const zones = Object.values(dns.findResources("AWS::Route53::HostedZone"));
  assert.equal(zones.length, 3);
  for (const zone of zones) {
    assert.equal(zone.DeletionPolicy, "Retain");
  }
});

test("fidant.eu and fidant.org declare that they send no mail", () => {
  for (const zoneName of ["fidant.eu", "fidant.org"]) {
    dns.hasResourceProperties("AWS::Route53::RecordSet", {
      HostedZoneId: zoneRef(zoneName),
      Type: "MX",
      ResourceRecords: ["0 ."],
    });
    dns.hasResourceProperties("AWS::Route53::RecordSet", {
      HostedZoneId: zoneRef(zoneName),
      Name: `_dmarc.${zoneName}.`,
      ResourceRecords: ['"v=DMARC1; p=reject"'],
    });
  }
});

test("only Let's Encrypt and Amazon may issue for any name, only Let's Encrypt over HTTP-01 for a relay's, and no wildcards", () => {
  for (const zoneName of ["fidant.se", "fidant.eu", "fidant.org"]) {
    dns.hasResourceProperties("AWS::Route53::RecordSet", {
      HostedZoneId: zoneRef(zoneName),
      Name: `${zoneName}.`,
      Type: "CAA",
      ResourceRecords: ['0 issue "letsencrypt.org"', '0 issue "amazon.com"', '0 issuewild ";"'],
    });
  }
  dns.hasResourceProperties("AWS::Route53::RecordSet", {
    HostedZoneId: zoneRef("fidant.se"),
    Name: "relay.fidant.se.",
    Type: "CAA",
    ResourceRecords: ['0 issue "letsencrypt.org; validationmethods=http-01"', '0 issuewild ";"'],
  });
  assert.equal(
    Object.values(dns.findResources("AWS::Route53::RecordSet")).filter(
      (record) => record.Properties.Type === "CAA",
    ).length,
    4,
  );
});

test("fidant.se gets the mail records", () => {
  const zone = zoneRef("fidant.se");
  dns.hasResourceProperties("AWS::Route53::RecordSet", {
    HostedZoneId: zone,
    Name: "fidant.se.",
    Type: "TXT",
    ResourceRecords: ['"verify=1"', '"v=spf1 include:mail.example ~all"'],
  });
  dns.hasResourceProperties("AWS::Route53::RecordSet", {
    HostedZoneId: zone,
    Type: "MX",
    ResourceRecords: ["10 mx.example"],
  });
  dns.hasResourceProperties("AWS::Route53::RecordSet", {
    HostedZoneId: zone,
    Name: "key._domainkey.fidant.se.",
    Type: "CNAME",
  });
});

test("fidant.se holds the SES records for notify with SPF and MX, and no other zone has any", () => {
  const records = [
    ["notify.fidant.se.", "MX", ["0 ."]],
    ["notify.fidant.se.", "TXT", ['"v=spf1 -all"']],
    ["bounce.notify.fidant.se.", "MX", ["10 feedback-smtp.eu-north-1.amazonses.com"]],
    ["bounce.notify.fidant.se.", "TXT", ['"v=spf1 include:amazonses.com -all"']],
  ] as const;
  const all = Object.values(dns.findResources("AWS::Route53::RecordSet"));
  for (const [Name, Type, ResourceRecords] of records) {
    const found = all.filter((r) => r.Properties.Name === Name && r.Properties.Type === Type);
    assert.equal(found.length, 1);
    assert.deepEqual(found[0]?.Properties.ResourceRecords, ResourceRecords);
    assert.deepEqual(found[0]?.Properties.HostedZoneId, zoneRef("fidant.se"));
  }
  assert.equal(all.filter((r) => String(r.Properties.Name).startsWith("_dmarc.notify")).length, 0);
  for (const template of [dns, committed]) {
    const rows = Object.values(template.findResources(recordSet));
    const isNotify = (name: string) =>
      name.endsWith("notify.fidant.se.") ||
      name.startsWith("notify.") ||
      name.startsWith("bounce.notify.") ||
      name.includes("._domainkey.notify.");
    for (const record of rows.filter((r) => isNotify(String(r.Properties.Name)))) {
      assert.deepEqual(record.Properties.HostedZoneId, zoneRef("fidant.se"));
    }
    for (const zoneName of ["fidant.eu", "fidant.org"]) {
      for (const record of rows.filter(
        (r) => JSON.stringify(r.Properties.HostedZoneId) === JSON.stringify(zoneRef(zoneName)),
      )) {
        assert.doesNotMatch(String(record.Properties.Name), /^(notify|bounce\.notify)\./);
      }
    }
  }
  for (const record of all) {
    if (record.Properties.Type === "TXT") {
      assert.doesNotMatch(JSON.stringify(record.Properties.ResourceRecords), /ruf=/);
    }
  }
});

test("fidant.se sends mail for relay.fidant.se to SES in eu-north-1, has no mail sent from it, and has no other record at that name but the relays' CAA", () => {
  for (const template of [dns, committed]) {
    const records = Object.values(template.findResources(recordSet)).filter(
      (record) => record.Properties.Name === "relay.fidant.se.",
    );
    assert.deepEqual(
      records.map((record) => [
        record.Properties.Type,
        record.Properties.ResourceRecords,
        JSON.stringify(record.Properties.HostedZoneId),
      ]),
      [
        ["MX", ["10 inbound-smtp.eu-north-1.amazonaws.com"], JSON.stringify(zoneRef("fidant.se"))],
        ["TXT", ['"v=spf1 -all"'], JSON.stringify(zoneRef("fidant.se"))],
        [
          "CAA",
          ['0 issue "letsencrypt.org; validationmethods=http-01"', '0 issuewild ";"'],
          JSON.stringify(zoneRef("fidant.se")),
        ],
      ],
    );
  }
});

test("every site name gets an A and an AAAA alias to its zone's distribution, with no lifetime of its own", () => {
  for (const zoneName of zoneNames) {
    for (const name of [zoneName, `www.${zoneName}`]) {
      for (const type of ["A", "AAAA"]) {
        const records = Object.values(dns.findResources(recordSet)).filter(
          (record) => record.Properties.Name === `${name}.` && record.Properties.Type === type,
        );
        assert.deepEqual(
          records.map(({ Properties: p }) => [
            p.HostedZoneId,
            p.AliasTarget,
            p.ResourceRecords,
            p.TTL,
          ]),
          [
            [
              zoneRef(zoneName),
              { DNSName: fixturePages[zoneName], HostedZoneId: "Z2FDTNDATAQYW2" },
              undefined,
              undefined,
            ],
          ],
          `${name} ${type}`,
        );
      }
    }
  }
  const aaaa = Object.values(dns.findResources(recordSet, { Properties: { Type: "AAAA" } }));
  assert.deepEqual(
    aaaa.map(({ Properties: p }) => p.Name).sort(),
    siteNames.map((name) => `${name}.`).sort(),
  );
});

test("the site names keep their construct IDs, so their A records update in place", () => {
  const ids = Object.entries(dns.findResources(recordSet, { Properties: { Type: "A" } }))
    .filter(([, record]) => siteNames.includes(String(record.Properties.Name).replace(/\.$/, "")))
    .map(([id]) => id)
    .sort();
  assert.deepEqual(
    ids,
    [
      "fidanteufidanteuADA050B3B",
      "fidanteuwwwfidanteuA0D39984D",
      "fidantorgfidantorgADD05F5B5",
      "fidantorgwwwfidantorgAB4983E84",
      "fidantsefidantseAB88C468C",
      "fidantsewwwfidantseA27B9424D",
    ].sort(),
  );
});

test("a zone with no distribution in pageTargets stops the synth", () => {
  assert.throws(
    () =>
      new DnsStack(new App(), "Dns", {
        env: { account, region: "eu-north-1" },
        mail: { apexTxt: [], mx: [], cnames: [], dmarc: undefined },
        relayAddresses: {},
        signalTargets: {},
        pageTargets: { "fidant.se": "d1se.cloudfront.net", "fidant.eu": "d2eu.cloudfront.net" },
        certificateRecords: [],
      }),
    /pageTargets has no distribution for fidant\.org\./,
  );
});

test("no zone has a turn. record", () => {
  for (const template of [dns, committed]) {
    const turn = Object.values(template.findResources(recordSet)).filter((record) =>
      String(record.Properties.Name).startsWith("turn."),
    );
    assert.deepEqual(turn, []);
  }
});

test("only fidant.se gets a record per relay box, each pointing at its own address over IPv4 only", () => {
  const relay = Object.values(dns.findResources(recordSet)).filter((record) =>
    String(record.Properties.Name).includes(".relay."),
  );
  assert.deepEqual(
    relay.map(({ Properties: p }) => [p.HostedZoneId, p.Name, p.Type, p.ResourceRecords]),
    [
      [zoneRef("fidant.se"), "sto.relay.fidant.se.", "A", ["198.51.100.7"]],
      [zoneRef("fidant.se"), "fra.relay.fidant.se.", "A", ["198.51.100.8"]],
    ],
  );
});

test("FidantDns points every relay's name at the address FidantApp outputs for it, over IPv4, and no other zone has a relay record", () => {
  const records = Object.values(committed.findResources(recordSet)).filter(
    (record) =>
      String(record.Properties.Name).includes(".relay.") &&
      !String(record.Properties.Name).includes("._domainkey."),
  );
  assert.deepEqual(
    records.map(({ Properties: p }) => [p.Name, p.Type, p.ResourceRecords]).sort(),
    relays.map(({ id }) => [`${relayName(id)}.`, "A", [relayAddresses[id]]]).sort(),
  );
});

test("only fidant.se gets a signaling name per target, pointing at its load balancer for 60 seconds", () => {
  const records = Object.values(dns.findResources(recordSet)).filter((record) =>
    String(record.Properties.Name).includes(".signal."),
  );
  assert.deepEqual(
    records.map(({ Properties: p }) => [p.HostedZoneId, p.Name, p.Type, p.ResourceRecords, p.TTL]),
    [
      [
        zoneRef("fidant.se"),
        "sto.signal.fidant.se.",
        "CNAME",
        ["fidant-signal-1.eu-north-1.elb.amazonaws.com"],
        "60",
      ],
    ],
  );
});

test("the committed config points sto.signal.fidant.se at the signaling load balancer and has no other signaling name", () => {
  const records = Object.values(committed.findResources(recordSet)).filter((record) =>
    /^[a-z]+\.signal\./.test(String(record.Properties.Name)),
  );
  assert.deepEqual(
    records.map(({ Properties: p }) => [p.Name, p.Type, p.ResourceRecords]),
    [["sto.signal.fidant.se.", "CNAME", ["fidant-signal-1565593186.eu-north-1.elb.amazonaws.com"]]],
  );
});

test("the committed config publishes one validation record per certificate name, in that name's zone", () => {
  for (const { name, value } of certificateRecords) {
    assert.match(name, /^_[0-9a-f]{32}\./);
    assert.match(value, /^_[0-9a-f]{32}\.[a-z0-9]+\.acm-validations\.aws\.$/);
  }
  assert.deepEqual(
    certificateRecords.map(({ name }) => name.replace(/^_[0-9a-f]{32}\./, "")).sort(),
    [...siteNames, ...signals.map(({ id }) => signalName(id))].map((name) => `${name}.`).sort(),
  );

  const zones = committed.findResources("AWS::Route53::HostedZone");
  const published = Object.values(committed.findResources(recordSet))
    .filter((record) => String(record.Properties.ResourceRecords).endsWith(".acm-validations.aws."))
    .map(({ Properties: p }) => {
      assert.ok(p.Name.endsWith(`.${zones[p.HostedZoneId.Ref]?.Properties.Name}`), p.Name);
      return [p.Name, p.Type, p.ResourceRecords];
    });
  assert.deepEqual(
    published.sort(),
    certificateRecords.map(({ name, value }) => [name, "CNAME", [value]]).sort(),
  );
});

test("the committed config holds a certificate ID for every zone and every signaling server", () => {
  assert.deepEqual(Object.keys(certificateIds.pages).sort(), [...zoneNames].sort());
  assert.deepEqual(Object.keys(certificateIds.signal).sort(), signals.map(({ id }) => id).sort());
  for (const id of [
    ...Object.values(certificateIds.pages),
    ...Object.values(certificateIds.signal),
  ]) {
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  }
});

function appBox(): Template {
  const stack = stacksFor(pocAccount).find((child) => child.stackName === "FidantApp");
  return Template.fromStack(stack as Stack);
}

function instanceNamed(box: Template, name: string) {
  const [instance, ...others] = Object.entries(
    box.findResources("AWS::Lightsail::Instance", {
      Properties: { InstanceName: Match.stringLikeRegexp(name) },
    }),
  );
  assert.ok(instance && others.length === 0, name);
  return instance;
}

function alarmsNamed(box: Template, prefix: string) {
  return Object.values(box.findResources("AWS::CloudWatch::Alarm"))
    .map((alarm) => alarm.Properties)
    .filter((alarm) => String(alarm.AlarmName).startsWith(prefix));
}

function topicNamed(box: Template, displayName: string | undefined): { Ref: string } {
  const ids = Object.entries(box.findResources("AWS::SNS::Topic"))
    .filter(([, topic]) => topic.Properties?.DisplayName === displayName)
    .map(([id]) => id);
  assert.equal(ids.length, 1, displayName ?? "no display name");
  return { Ref: ids[0] ?? "" };
}

function alertTopic(box: Template): { Ref: string } {
  return topicNamed(box, "Fidant relay");
}

function requestTopic(box: Template): { Ref: string } {
  return topicNamed(box, "Fidant relay requests");
}

function onlyId(box: Template, type: string, prefix = /^/): string {
  const ids = Object.keys(box.findResources(type)).filter((id) => prefix.test(id));
  assert.equal(ids.length, 1, type);
  return ids[0] ?? "";
}

function identityFor(box: Template, domain: string): string {
  const ids = Object.entries(box.findResources("AWS::SES::EmailIdentity"))
    .filter(([, identity]) => identity.Properties.EmailIdentity === domain)
    .map(([id]) => id);
  assert.equal(ids.length, 1, domain);
  return ids[0] ?? "";
}

function topicPolicyFor(box: Template, topic: { Ref: string }) {
  const policies = Object.entries(box.findResources("AWS::SNS::TopicPolicy")).filter(
    ([, policy]) => JSON.stringify(policy.Properties.Topics) === JSON.stringify([topic]),
  );
  assert.equal(policies.length, 1, topic.Ref);
  const [id, policy] = policies[0] ?? [];
  return { id: id ?? "", properties: policy?.Properties };
}

const relayCamelPorts = [
  { protocol: "tcp", fromPort: 22, toPort: 22, cidrListAliases: ["lightsail-connect"] },
  { protocol: "tcp", fromPort: 80, toPort: 80, cidrs: ["0.0.0.0/0"], ipv6Cidrs: ["::/0"] },
  { protocol: "tcp", fromPort: 443, toPort: 443, cidrs: ["0.0.0.0/0"], ipv6Cidrs: ["::/0"] },
  { protocol: "udp", fromPort: 3478, toPort: 3478, cidrs: ["0.0.0.0/0"], ipv6Cidrs: ["::/0"] },
  { protocol: "udp", fromPort: 49152, toPort: 65535, cidrs: ["0.0.0.0/0"], ipv6Cidrs: ["::/0"] },
];

function relayCapFunction(box: Template) {
  const functions = Object.entries(box.findResources("AWS::Lambda::Function"))
    .filter(([id]) => id.startsWith("RelayCap"))
    .map(([, fn]) => fn);
  assert.equal(functions.length, 1);
  return functions[0]?.Properties;
}

test("the relay cap checks the relay box's traffic every 5 minutes", () => {
  const box = appBox();
  const [relayId] = instanceNamed(box, "^fidant-relay-sto-");
  const properties = relayCapFunction(box);
  assert.equal(properties.Runtime, "nodejs24.x");
  assert.equal(properties.Handler, "index.handler");
  assert.equal(properties.Timeout, 30);
  const variables = properties.Environment.Variables;
  assert.deepEqual(Object.keys(variables).sort(), [
    "ALLOWANCE_BYTES",
    "BOXES",
    "BUDGET_USD",
    "RELAYS",
    "STATUS_URL",
    "USD_PER_GB",
  ]);
  assert.equal(variables.ALLOWANCE_BYTES, "2000000000000");
  assert.equal(variables.BUDGET_USD, "20");
  assert.equal(variables.USD_PER_GB, "0.09");
  assert.equal(variables.RELAYS, '["sto"]');
  assert.equal(variables.STATUS_URL, "https://sto.signal.fidant.se/relay-status");
  assert.deepEqual(sdkCall(variables.BOXES), [
    {
      box: `{Ref:${relayId}}`,
      openPorts: relayCamelPorts,
      cappedPorts: relayCamelPorts.slice(0, 2),
    },
  ]);
  box.hasResourceProperties("AWS::Events::Rule", { ScheduleExpression: "rate(5 minutes)" });
  box.hasResourceProperties("AWS::Lambda::EventInvokeConfig", { MaximumRetryAttempts: 0 });
});

test("every box the relay cap counts is a micro_3_0 bundle, which the 2 TB pool per box assumes", () => {
  const box = appBox();
  const listed = sdkCall(relayCapFunction(box).Environment.Variables.BOXES).map(
    (entry: { box: string }) => entry.box.slice("{Ref:".length, -1),
  );
  const instances = box.findResources("AWS::Lightsail::Instance");
  assert.equal(listed.length, 1);
  for (const id of listed) {
    assert.equal(instances[id]?.Properties.BundleId, "micro_3_0", id);
  }
});

test("the relay cap may only read instance metrics, list the boxes, set the relay box's ports, and keep its state", () => {
  const box = appBox();
  const [relayId] = instanceNamed(box, "^fidant-relay-sto-");
  const policies = Object.values(box.findResources("AWS::IAM::Policy")).filter((policy) =>
    policy.Properties.Roles?.[0].Ref.startsWith("RelayCap"),
  );
  assert.equal(policies.length, 1);
  const statements = policies[0]?.Properties.PolicyDocument.Statement;
  assert.equal(statements.length, 3);
  assert.deepEqual(statements[0], {
    Action: ["lightsail:GetInstanceMetricData", "lightsail:GetInstances"],
    Effect: "Allow",
    Resource: "*",
  });
  assert.deepEqual(statements[1], {
    Action: "lightsail:PutInstancePublicPorts",
    Effect: "Allow",
    Resource: { "Fn::GetAtt": [relayId, "InstanceArn"] },
  });
  assert.deepEqual(statements[2].Action, ["ssm:GetParameter", "ssm:PutParameter"]);
  assert.equal(statements[2].Effect, "Allow");
  const resource = statements[2].Resource["Fn::Join"];
  assert.match(resource[1].at(-1), /:parameter\/fidant\/relay-cap$/);
});

test("the relay cap runs as the role relayCapRoleName, which FidantWatch's box ports watch leaves out and which no name the boundary keeps deploy jobs from writing covers", () => {
  const box = appBox();
  const roles = Object.entries(box.findResources("AWS::IAM::Role")).filter(([id]) =>
    id.startsWith("RelayCap"),
  );
  assert.deepEqual(
    roles.map(([, role]) => role.Properties.RoleName),
    [relayCapRoleName],
  );
  const boundary = Object.values(
    ciTemplate(pocAccount).findResources("AWS::IAM::ManagedPolicy", {
      Properties: { ManagedPolicyName: "fidant-deploy-boundary" },
    }),
  )[0]?.Properties.PolicyDocument;
  const protectedRoles = [...JSON.stringify(boundary).matchAll(/:role\/([^"]+)/g)].map(
    ([, name]) => new RegExp(`^${(name ?? "").replaceAll("*", ".*")}$`, "i"),
  );
  assert.ok(protectedRoles.length >= 2);
  for (const name of protectedRoles) {
    assert.doesNotMatch(relayCapRoleName, name);
  }
});

function loggedMetric(line: string) {
  const metric = JSON.parse(line);
  const [declared] = metric._aws.CloudWatchMetrics;
  return {
    Namespace: declared.Namespace,
    MetricName: declared.Metrics[0].Name,
    Dimensions: declared.Dimensions[0].map((key: string) => ({ Name: key, Value: metric[key] })),
  };
}

test("relay traffic past 80 %, the cap, and a failing cap email the alert address", () => {
  const box = appBox();
  assert.deepEqual(
    Object.values(box.findResources("AWS::SNS::Subscription"))
      .filter((subscription) => subscription.Properties.TopicArn.Ref === alertTopic(box).Ref)
      .map((subscription) => [subscription.Properties.Protocol, subscription.Properties.Endpoint]),
    [["email", "budget-alert@fidant.se"]],
  );
  const alarms = alarmsNamed(box, "Fidant relay ");
  assert.equal(alarms.length, 8);
  const byName = (name: string) => alarms.find((alarm) => alarm.AlarmName === name);
  const notify = [alertTopic(box)];
  const now = new Date();
  for (const [name, threshold, logged] of [
    ["Fidant relay traffic past 80 % of the allowance", 1_600_000_000_000, metricLine(0, now)],
    ["Fidant relay stopped: overage budget reached", 20, overageLine(0, now)],
    ["Fidant relay cap failing", 1, undefined],
  ] as const) {
    const alarm = byName(name);
    assert.ok(alarm, name);
    assert.equal(alarm.Threshold, threshold);
    assert.deepEqual(alarm.AlarmActions, notify);
    assert.deepEqual(alarm.OKActions, notify);
    if (logged) {
      const { Namespace, MetricName, Dimensions } = loggedMetric(logged);
      assert.equal(alarm.Namespace, Namespace);
      assert.equal(alarm.MetricName, MetricName);
      assert.equal(alarm.ComparisonOperator, "GreaterThanOrEqualToThreshold");
      assert.deepEqual(alarm.Dimensions, Dimensions);
      assert.equal(alarm.Statistic, "Maximum");
      assert.equal(alarm.Period, 300);
      assert.equal(alarm.EvaluationPeriods, 1);
      assert.equal(alarm.TreatMissingData, "ignore");
    }
  }
});

test("six failed hourly looks in a row at the site check's runs email the alert address, and so do looks that stop, once the alarm's evaluation range holds no good one", () => {
  const box = appBox();
  const fn = onlyId(box, "AWS::Lambda::Function", /^SiteCheck/);
  const properties = box.findResources("AWS::Lambda::Function")[fn]?.Properties;
  assert.equal(properties.Runtime, "nodejs24.x");
  assert.equal(properties.Handler, "index.handler");
  assert.equal(properties.Timeout, 30);
  const role = properties.Role["Fn::GetAtt"][0];
  assert.deepEqual(
    Object.values(box.findResources("AWS::IAM::Policy")).filter(
      (policy) => policy.Properties.Roles?.[0].Ref === role,
    ),
    [],
    "it calls nothing in AWS",
  );
  box.hasResourceProperties("AWS::Lambda::EventInvokeConfig", {
    FunctionName: { Ref: fn },
    MaximumRetryAttempts: 0,
  });
  const [rule] = Object.values(box.findResources("AWS::Events::Rule")).filter((found) =>
    JSON.stringify(found.Properties.Targets).includes(fn),
  );
  assert.equal(rule?.Properties.ScheduleExpression, "rate(1 hour)");
  assert.deepEqual(
    Object.keys(rule?.Properties.Targets[0]).filter((key) => key.startsWith("Input")),
    [],
    "the function gets the scheduled event itself, with its time",
  );
  const [alarm] = alarmsNamed(box, "Fidant site check has stopped");
  assert.ok(alarm);
  assert.equal(alarm.Namespace, "AWS/Lambda");
  assert.equal(alarm.MetricName, "Errors");
  assert.deepEqual(alarm.Dimensions, [{ Name: "FunctionName", Value: { Ref: fn } }]);
  assert.equal(alarm.Statistic, "Minimum");
  assert.equal(alarm.Period, 3600);
  assert.equal(alarm.Threshold, 1);
  assert.equal(alarm.ComparisonOperator, "GreaterThanOrEqualToThreshold");
  assert.equal(alarm.EvaluationPeriods, 6);
  assert.equal(alarm.DatapointsToAlarm, 6);
  assert.equal(alarm.TreatMissingData, "breaching");
  assert.deepEqual(alarm.AlarmActions, [alertTopic(box)]);
  assert.deepEqual(alarm.OKActions, [alertTopic(box)]);
});

test("a relay that is down and a status that can't be read each email the alert address after 10 minutes", () => {
  const box = appBox();
  const notify = [alertTopic(box)];
  const logged = statusLines(["sto"], [{ id: "sto", up: true }], new Date()).map(loggedMetric);
  for (const [name, metricName] of [
    ["Fidant relay status unreachable", "RelayStatusOk"],
    ["Fidant relay sto unavailable", "RelayUp"],
  ] as const) {
    const alarm = alarmsNamed(box, name)[0];
    assert.ok(alarm, name);
    assert.deepEqual(
      {
        Namespace: alarm.Namespace,
        MetricName: alarm.MetricName,
        Dimensions: alarm.Dimensions,
      },
      logged.find((metric) => metric.MetricName === metricName),
    );
    assert.equal(alarm.Statistic, "Maximum");
    assert.equal(alarm.Period, 300);
    assert.equal(alarm.Threshold, 1);
    assert.equal(alarm.ComparisonOperator, "LessThanThreshold");
    assert.equal(alarm.EvaluationPeriods, 2);
    assert.equal(alarm.DatapointsToAlarm, 2);
    assert.equal(alarm.TreatMissingData, "ignore");
    assert.deepEqual(alarm.AlarmActions, notify);
    assert.deepEqual(alarm.OKActions, notify);
  }
});

test("a relay with more than one box for an hour, or with no box count for an hour, emails the alert address", () => {
  const box = appBox();
  const [, relay] = instanceNamed(box, "^fidant-relay-sto-");
  const [line] = boxLines(["sto"], [relay.Properties.InstanceName], new Date());
  assert.equal(JSON.parse(line ?? "").RelayBoxes, 1);
  const alarm = alarmsNamed(box, "Fidant relay sto has more than one box, or no box count")[0];
  assert.ok(alarm);
  assert.deepEqual(
    { Namespace: alarm.Namespace, MetricName: alarm.MetricName, Dimensions: alarm.Dimensions },
    loggedMetric(line ?? ""),
  );
  assert.equal(alarm.Statistic, "Minimum");
  assert.equal(alarm.Period, 300);
  assert.equal(alarm.Threshold, 1);
  assert.equal(alarm.ComparisonOperator, "GreaterThanThreshold");
  assert.equal(alarm.EvaluationPeriods, 12);
  assert.equal(alarm.DatapointsToAlarm, 12);
  assert.equal(alarm.TreatMissingData, "breaching");
  assert.deepEqual(alarm.AlarmActions, [alertTopic(box)]);
  assert.deepEqual(alarm.OKActions, [alertTopic(box)]);
});

function metricFilter(signal: Template, metricName: string) {
  const [filter, ...rest] = Object.values(
    signal.findResources("AWS::Logs::MetricFilter", {
      Properties: { MetricTransformations: [{ MetricName: metricName }] },
    }),
  );
  assert.ok(filter, metricName);
  assert.deepEqual(rest, []);
  return filter.Properties;
}

test("a relay whose certificate has under 14 days left emails the alert address, and missing data changes nothing", () => {
  const { signal } = signalApp();
  const { MetricTransformations, ...filter } = metricFilter(signal, "RelayCertDaysLeft");
  assert.deepEqual(filter, {
    FilterPattern: '{ $.event = "relay-cert" }',
    LogGroupName: { Ref: onlyOf(signal, "AWS::Logs::LogGroup").id },
  });
  assert.deepEqual(MetricTransformations, [
    {
      MetricNamespace: "Fidant",
      MetricName: "RelayCertDaysLeft",
      MetricValue: "$.daysLeft",
      Dimensions: [{ Key: "Relay", Value: "$.relay" }],
    },
  ]);
  const box = appBox();
  const [alarm] = alarmsNamed(box, "Fidant relay sto TLS certificate has under 14 days left");
  assert.ok(alarm);
  assert.equal(alarm.Namespace, "Fidant");
  assert.equal(alarm.MetricName, "RelayCertDaysLeft");
  assert.deepEqual(alarm.Dimensions, [{ Name: "Relay", Value: "sto" }]);
  assert.equal(alarm.Statistic, "Minimum");
  assert.equal(alarm.Period, 60);
  assert.equal(alarm.Threshold, 14);
  assert.equal(alarm.ComparisonOperator, "LessThanThreshold");
  assert.equal(alarm.EvaluationPeriods, 1);
  assert.equal(alarm.TreatMissingData, "ignore");
  assert.deepEqual(alarm.AlarmActions, [alertTopic(box)]);
  assert.deepEqual(alarm.OKActions, [alertTopic(box)]);
});

test("a relay whose certificate key went back to an earlier one emails the alert address", () => {
  const { signal } = signalApp();
  const { MetricTransformations, ...filter } = metricFilter(signal, "RelayKeyReturns");
  assert.deepEqual(filter, {
    FilterPattern: '{ ($.event = "relay-key") && ($.returned IS TRUE) }',
    LogGroupName: { Ref: onlyOf(signal, "AWS::Logs::LogGroup").id },
  });
  const [{ MetricValue, ...metric }] = MetricTransformations;
  assert.equal(MetricValue, "1");
  const box = appBox();
  const [alarm] = alarmsNamed(box, "Fidant relay key went back");
  assert.ok(alarm);
  assert.deepEqual({ MetricNamespace: alarm.Namespace, MetricName: alarm.MetricName }, metric);
  assert.equal(alarm.Dimensions, undefined);
  assert.equal(alarm.Statistic, "Sum");
  assert.equal(alarm.Period, 300);
  assert.equal(alarm.Threshold, 1);
  assert.equal(alarm.ComparisonOperator, "GreaterThanOrEqualToThreshold");
  assert.equal(alarm.EvaluationPeriods, 1);
  assert.equal(alarm.TreatMissingData, "notBreaching");
  assert.deepEqual(alarm.AlarmActions, [alertTopic(box)]);
  assert.deepEqual(alarm.OKActions, [alertTopic(box)]);
});

test("signaling near its connection limit, short of CPU or full emails the alert address, and missing data never does", () => {
  const { signal } = signalApp();
  const box = appBox();
  const { MetricTransformations, ...filter } = metricFilter(signal, "SignalFull");
  assert.deepEqual(filter, {
    FilterPattern: '{ ($.event = "upgrade-rejected") && ($.reason = "full") }',
    LogGroupName: { Ref: onlyOf(signal, "AWS::Logs::LogGroup").id },
  });
  assert.deepEqual(MetricTransformations, [
    { MetricNamespace: "Fidant", MetricName: "SignalFull", MetricValue: "1" },
  ]);

  const common = {
    ComparisonOperator: "GreaterThanOrEqualToThreshold",
    TreatMissingData: "notBreaching",
    AlarmActions: [alertTopic(box)],
    OKActions: [alertTopic(box)],
  };
  assert.deepEqual(alarmsNamed(box, "Fidant signaling "), [
    {
      ...common,
      AlarmName: "Fidant signaling nears its connection limit",
      Metrics: [
        {
          Id: "expr_1",
          Expression:
            'SELECT SUM(ActiveConnectionCount) FROM SCHEMA("AWS/ApplicationELB", LoadBalancer)',
          Period: 60,
          ReturnData: true,
        },
      ],
      Threshold: 1200,
      EvaluationPeriods: 5,
    },
    {
      ...common,
      AlarmName: "Fidant signaling CPU at 60 % or more",
      Namespace: "AWS/ECS",
      MetricName: "CPUUtilization",
      Dimensions: [
        { Name: "ClusterName", Value: onlyOf(signal, "AWS::ECS::Cluster").properties.ClusterName },
        { Name: "ServiceName", Value: onlyOf(signal, "AWS::ECS::Service").properties.ServiceName },
      ],
      Statistic: "Average",
      Period: 300,
      Threshold: 60,
      EvaluationPeriods: 3,
    },
    {
      ...common,
      AlarmName: "Fidant signaling full, connections refused",
      Namespace: "Fidant",
      MetricName: "SignalFull",
      Statistic: "Sum",
      Period: 300,
      Threshold: 1,
      EvaluationPeriods: 1,
    },
  ]);
});

test("fidant-poc has one load balancer, which the alarm that sums every load balancer's connections assumes", () => {
  const balancers = stacksFor(pocAccount).flatMap((stack) =>
    Object.keys(
      Template.fromStack(stack).findResources("AWS::ElasticLoadBalancingV2::LoadBalancer"),
    ),
  );
  assert.equal(balancers.length, 1);
});

test("the cap's Lambda code imports nothing outside its folder", () => {
  const folder = new URL("./relay-cap/", import.meta.url);
  const files = readdirSync(folder).filter((name) => !name.endsWith(".test.ts"));
  assert.ok(files.includes("index.mjs"));
  for (const file of files) {
    const source = readFileSync(new URL(file, folder), "utf8");
    for (const [, specifier = ""] of source.matchAll(/\bfrom\s+["']([^"']+)["']/g)) {
      if (specifier.startsWith(".")) {
        assert.ok(specifier.startsWith("./") && !specifier.includes(".."), `${file}: ${specifier}`);
      } else if (!specifier.startsWith("node:")) {
        assert.ok(
          ["@aws-sdk/client-lightsail", "@aws-sdk/client-ssm"].includes(specifier),
          `${file}: ${specifier}`,
        );
      }
    }
  }
});

test("the app sends mail as notify.fidant.se, with TLS required, no tracking and no suppression list", () => {
  const box = appBox();
  const configSet = onlyId(box, "AWS::SES::ConfigurationSet");
  assert.deepEqual(box.findResources("AWS::SES::ConfigurationSet")[configSet]?.Properties, {
    Name: "fidant-mail",
    DeliveryOptions: { MaxDeliverySeconds: 900, TlsPolicy: "REQUIRE" },
    SuppressionOptions: { SuppressedReasons: [] },
  });
  const identity = identityFor(box, "notify.fidant.se");
  assert.deepEqual(box.findResources("AWS::SES::EmailIdentity")[identity]?.Properties, {
    EmailIdentity: "notify.fidant.se",
    ConfigurationSetAttributes: { ConfigurationSetName: { Ref: configSet } },
    MailFromAttributes: { MailFromDomain: "bounce.notify.fidant.se" },
  });
});

function feedbackTopic(box: Template): string {
  return topicNamed(box, undefined).Ref;
}

test("bounces and complaints go only to a topic nobody subscribes to", () => {
  const box = appBox();
  const feedback = feedbackTopic(box);
  assert.deepEqual(
    Object.values(box.findResources("AWS::SNS::Subscription")).filter(
      (subscription) => subscription.Properties.TopicArn.Ref === feedback,
    ),
    [],
  );
  const destinations = Object.values(
    box.findResources("AWS::SES::ConfigurationSetEventDestination"),
  ).map((destination) => destination.Properties);
  assert.deepEqual(destinations, [
    {
      ConfigurationSetName: { Ref: onlyId(box, "AWS::SES::ConfigurationSet") },
      EventDestination: {
        Enabled: true,
        MatchingEventTypes: ["bounce", "complaint"],
        SnsDestination: { TopicARN: { Ref: feedback } },
      },
    },
  ]);
});

test("SES may publish to the feedback topic only for the configuration set and the identity", () => {
  const box = appBox();
  const feedback = feedbackTopic(box);
  const source = (resource: string, id: string) => ({
    "Fn::Join": [
      "",
      [
        "arn:",
        { Ref: "AWS::Partition" },
        `:ses:eu-north-1:${pocAccount}:${resource}/`,
        { Ref: id },
      ],
    ],
  });
  const policy = topicPolicyFor(box, { Ref: feedback });
  assert.deepEqual(
    policy.properties.PolicyDocument.Statement,
    [
      source("configuration-set", onlyId(box, "AWS::SES::ConfigurationSet")),
      source("identity", identityFor(box, "notify.fidant.se")),
    ].map((sourceArn, sid) => ({
      Sid: String(sid),
      Action: "sns:Publish",
      Effect: "Allow",
      Principal: { Service: "ses.amazonaws.com" },
      Resource: { Ref: feedback },
      Condition: { StringEquals: { "AWS:SourceAccount": pocAccount, "AWS:SourceArn": sourceArn } },
    })),
  );
});

function sdkCall(value: string | { "Fn::Join": [string, (string | { Ref: string })[]] }) {
  const text =
    typeof value === "string"
      ? value
      : value["Fn::Join"][1]
          .map((part) => (typeof part === "string" ? part : `{Ref:${part.Ref}}`))
          .join("");
  return JSON.parse(text);
}

test("the identity sends bounces and complaints to the feedback topic, then stops forwarding them by email", () => {
  const box = appBox();
  const feedback = feedbackTopic(box);
  const identity = identityFor(box, "notify.fidant.se");
  const topicPolicy = topicPolicyFor(box, { Ref: feedback }).id;
  const settings = Object.entries(box.findResources("Custom::AWS")).filter(([id]) =>
    id.startsWith("Mail"),
  );
  assert.deepEqual(
    settings.map(([, setting]) => {
      assert.deepEqual(setting.Properties.Update, setting.Properties.Create);
      assert.equal(setting.Properties.Delete, undefined);
      assert.equal(setting.Properties.InstallLatestAwsSdk, false);
      return sdkCall(setting.Properties.Create);
    }),
    [
      ...["Bounce", "Complaint"].map((type) => ({
        service: "SES",
        action: "SetIdentityNotificationTopic",
        parameters: {
          Identity: "notify.fidant.se",
          NotificationType: type,
          SnsTopic: `{Ref:${feedback}}`,
        },
        physicalResourceId: { id: `Mail${type}Topic` },
      })),
      {
        service: "SES",
        action: "SetIdentityFeedbackForwardingEnabled",
        parameters: { Identity: "notify.fidant.se", ForwardingEnabled: false },
        physicalResourceId: { id: "MailForwardingOff" },
      },
    ],
  );
  const ids = settings.map(([id]) => id);
  for (const [index, [, setting]] of settings.entries()) {
    for (const before of [index === 0 ? identity : ids[index - 1], topicPolicy]) {
      assert.ok(setting.DependsOn.includes(before), `${ids[index]} after ${before}`);
    }
  }
});

test("the function behind those settings may only set notification topics and forwarding, and the active rule set", () => {
  const box = appBox();
  const functions = Object.entries(box.findResources("AWS::Lambda::Function")).filter(
    ([id]) =>
      !id.startsWith("RelayCap") &&
      !id.startsWith("MailPause") &&
      !id.startsWith("RelayKeyPair") &&
      !id.startsWith("SiteCheck"),
  );
  assert.equal(functions.length, 1);
  const [functionId, fn] = functions[0] ?? [];
  for (const [, setting] of Object.entries(box.findResources("Custom::AWS"))) {
    assert.deepEqual(setting.Properties.ServiceToken, { "Fn::GetAtt": [functionId, "Arn"] });
  }
  const role = fn?.Properties.Role["Fn::GetAtt"][0];
  assert.deepEqual(box.findResources("AWS::IAM::Role")[role]?.Properties.ManagedPolicyArns, [
    {
      "Fn::Join": [
        "",
        [
          "arn:",
          { Ref: "AWS::Partition" },
          ":iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
        ],
      ],
    },
  ]);
  assert.deepEqual(
    Object.values(box.findResources("AWS::IAM::Policy"))
      .filter((policy) => policy.Properties.Roles?.[0].Ref === role)
      .flatMap((policy) => policy.Properties.PolicyDocument.Statement),
    [
      "ses:SetIdentityNotificationTopic",
      "ses:SetIdentityNotificationTopic",
      "ses:SetIdentityFeedbackForwardingEnabled",
      "ses:SetActiveReceiptRuleSet",
    ].map((action) => ({ Action: action, Effect: "Allow", Resource: "*" })),
  );
  const logGroup = fn?.Properties.LoggingConfig.LogGroup.Ref;
  assert.equal(box.findResources("AWS::Logs::LogGroup")[logGroup]?.Properties.RetentionInDays, 30);
});

test("the mail user may only send through the identity, and CDK gives it no key or password", () => {
  const box = appBox();
  const user = onlyId(box, "AWS::IAM::User");
  assert.deepEqual(box.findResources("AWS::IAM::User")[user]?.Properties, {
    UserName: "fidant-mail",
    PermissionsBoundary: `arn:aws:iam::${pocAccount}:policy/fidant-deploy-boundary`,
  });
  box.resourceCountIs("AWS::IAM::AccessKey", 0);
  const arn = (resource: string, id: string) => ({
    "Fn::Join": [
      "",
      [
        "arn:",
        { Ref: "AWS::Partition" },
        `:ses:eu-north-1:${pocAccount}:${resource}/`,
        { Ref: id },
      ],
    ],
  });
  const policies = Object.values(box.findResources("AWS::IAM::Policy"))
    .filter((policy) => policy.Properties.Users)
    .map((policy) => [policy.Properties.Users, policy.Properties.PolicyDocument.Statement]);
  assert.deepEqual(policies, [
    [
      [{ Ref: user }],
      [
        {
          Action: "ses:SendRawEmail",
          Effect: "Allow",
          Resource: [
            arn("identity", identityFor(box, "notify.fidant.se")),
            arn("configuration-set", onlyId(box, "AWS::SES::ConfigurationSet")),
          ],
        },
      ],
    ],
  ]);
});

test("FidantApp outputs only the relay boxes' addresses and key pair fingerprints, each identity's three DKIM records and the request bucket", () => {
  const box = appBox();
  const outputs = box.toJSON().Outputs;
  assert.deepEqual(Object.keys(outputs).sort(), [
    "Dkim1",
    "Dkim2",
    "Dkim3",
    "RelayStoIp",
    "RelayStoKeyFingerprint",
    "RequestBucket",
    "RequestDkim1",
    "RequestDkim2",
    "RequestDkim3",
  ]);
  for (const [prefix, domain] of [
    ["Dkim", "notify.fidant.se"],
    ["RequestDkim", "relay.fidant.se"],
  ] as const) {
    const identity = identityFor(box, domain);
    for (const n of [1, 2, 3]) {
      assert.deepEqual(outputs[`${prefix}${n}`].Value, {
        "Fn::Join": [
          "",
          [
            { "Fn::GetAtt": [identity, `DkimDNSTokenName${n}`] },
            " CNAME ",
            { "Fn::GetAtt": [identity, `DkimDNSTokenValue${n}`] },
          ],
        ],
      });
    }
  }
  assert.deepEqual(outputs.RequestBucket.Value, { Ref: onlyId(box, "AWS::S3::Bucket") });
  assert.deepEqual(outputs.RelayStoKeyFingerprint.Value, {
    "Fn::GetAtt": [onlyId(box, "Custom::RelayKeyPair"), "Fingerprint"],
  });
});

function requestBucket(box: Template) {
  const id = onlyId(box, "AWS::S3::Bucket");
  return { id, resource: box.findResources("AWS::S3::Bucket")[id] };
}

test("SES receives mail for relay.fidant.se, with nothing else set on that identity", () => {
  const box = appBox();
  assert.deepEqual(
    box.findResources("AWS::SES::EmailIdentity")[identityFor(box, "relay.fidant.se")]?.Properties,
    { EmailIdentity: "relay.fidant.se" },
  );
});

test("the one receipt rule takes only limit@relay.fidant.se, scans it and stores it under mail/, with no bounce", () => {
  const box = appBox();
  const ruleSet = onlyId(box, "AWS::SES::ReceiptRuleSet");
  assert.deepEqual(box.findResources("AWS::SES::ReceiptRuleSet")[ruleSet]?.Properties, {
    RuleSetName: "fidant-relay-requests",
  });
  const rules = Object.values(box.findResources("AWS::SES::ReceiptRule"));
  assert.equal(rules.length, 1);
  const { RuleSetName, Rule } = rules[0]?.Properties ?? {};
  assert.deepEqual(RuleSetName, { Ref: ruleSet });
  assert.deepEqual(Rule.Recipients, ["limit@relay.fidant.se"]);
  assert.equal(Rule.ScanEnabled, true);
  assert.equal(Rule.Enabled, true);
  assert.deepEqual(Rule.Actions, [
    { S3Action: { BucketName: { Ref: requestBucket(box).id }, ObjectKeyPrefix: "mail/" } },
  ]);
  assert.ok(rules[0]?.DependsOn.includes(onlyId(box, "AWS::S3::BucketPolicy")));
});

test("the deploy makes the request rule set the active one, and turns receiving off before deleting it", () => {
  const box = appBox();
  const settings = box.findResources("Custom::AWS");
  const ids = Object.keys(settings).filter((id) => !id.startsWith("Mail"));
  assert.equal(ids.length, 1);
  const setting = settings[ids[0] ?? ""];
  assert.deepEqual(setting?.Properties.Update, setting?.Properties.Create);
  assert.equal(setting?.Properties.InstallLatestAwsSdk, false);
  assert.deepEqual(sdkCall(setting?.Properties.Create), {
    service: "SES",
    action: "SetActiveReceiptRuleSet",
    parameters: { RuleSetName: `{Ref:${onlyId(box, "AWS::SES::ReceiptRuleSet")}}` },
    physicalResourceId: { id: "RequestRulesActive" },
  });
  assert.deepEqual(sdkCall(setting?.Properties.Delete), {
    service: "SES",
    action: "SetActiveReceiptRuleSet",
  });
});

test("the request bucket is private, encrypted, unversioned, kept unless its first create fails, and deletes every object 30 days after it is written", () => {
  const box = appBox();
  const { resource } = requestBucket(box);
  assert.equal(resource?.DeletionPolicy, "RetainExceptOnCreate");
  assert.equal(resource?.UpdateReplacePolicy, "Retain");
  const { NotificationConfiguration, ...properties } = resource?.Properties ?? {};
  assert.ok(NotificationConfiguration);
  assert.deepEqual(properties, {
    BucketName: `fidant-relay-requests-${pocAccount}`,
    BucketEncryption: {
      ServerSideEncryptionConfiguration: [
        { ServerSideEncryptionByDefault: { SSEAlgorithm: "AES256" } },
      ],
    },
    LifecycleConfiguration: {
      Rules: [
        {
          AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
          ExpirationInDays: 30,
          Status: "Enabled",
        },
      ],
    },
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
  });
});

test("the request bucket policy lets only SES put objects, under mail/ and for this account, and denies plain HTTP", () => {
  const box = appBox();
  const { id } = requestBucket(box);
  const policy = box.findResources("AWS::S3::BucketPolicy")[onlyId(box, "AWS::S3::BucketPolicy")];
  assert.deepEqual(policy?.Properties.Bucket, { Ref: id });
  assert.deepEqual(policy?.Properties.PolicyDocument.Statement, [
    {
      Action: "s3:*",
      Condition: { Bool: { "aws:SecureTransport": "false" } },
      Effect: "Deny",
      Principal: { AWS: "*" },
      Resource: [
        { "Fn::GetAtt": [id, "Arn"] },
        { "Fn::Join": ["", [{ "Fn::GetAtt": [id, "Arn"] }, "/*"]] },
      ],
    },
    {
      Action: "s3:PutObject",
      Condition: { StringEquals: { "aws:SourceAccount": { Ref: "AWS::AccountId" } } },
      Effect: "Allow",
      Principal: { Service: "ses.amazonaws.com" },
      Resource: { "Fn::Join": ["", [{ "Fn::GetAtt": [id, "Arn"] }, "/mail/*"]] },
    },
  ]);
});

test("each stored mail alerts its own topic with the object's key, apart from every alarm's topic", () => {
  const box = appBox();
  const { resource } = requestBucket(box);
  const requests = requestTopic(box);
  assert.deepEqual(resource?.Properties.NotificationConfiguration, {
    TopicConfigurations: [
      {
        Event: "s3:ObjectCreated:*",
        Filter: { S3Key: { Rules: [{ Name: "prefix", Value: "mail/" }] } },
        Topic: requests,
      },
    ],
  });
  for (const alarm of Object.values(box.findResources("AWS::CloudWatch::Alarm"))) {
    assert.doesNotMatch(JSON.stringify(alarm.Properties), new RegExp(`"${requests.Ref}"`));
  }
  assert.deepEqual(
    Object.values(box.findResources("AWS::SNS::Subscription"))
      .filter((subscription) => subscription.Properties.TopicArn.Ref === requests.Ref)
      .map((subscription) => [subscription.Properties.Protocol, subscription.Properties.Endpoint]),
    [["email", "budget-alert@fidant.se"]],
  );
  const policy = topicPolicyFor(box, requests);
  assert.deepEqual(policy.properties.PolicyDocument.Statement, [
    {
      Sid: "0",
      Action: "sns:Publish",
      Effect: "Allow",
      Principal: { Service: "s3.amazonaws.com" },
      Resource: requests,
      Condition: {
        StringEquals: {
          "AWS:SourceAccount": pocAccount,
          "AWS:SourceArn": `arn:aws:s3:::fidant-relay-requests-${pocAccount}`,
        },
      },
    },
  ]);
  assert.ok(resource?.DependsOn.includes(policy.id));
});

test("renaming RequestRulesActive turns receiving off and renaming RequestAlerts needs a new subscription confirmation", () => {
  const box = appBox();
  assert.deepEqual(
    [
      Object.keys(box.findResources("Custom::AWS")).filter((id) =>
        id.startsWith("RequestRulesActive"),
      ),
      Object.keys(box.findResources("AWS::SNS::Topic")).filter((id) =>
        id.startsWith("RequestAlerts"),
      ),
    ],
    [["RequestRulesActive1695FB23"], ["RequestAlerts6CB97B24"]],
  );
});

test("FidantApp keeps the signaling images, where only live moves and only untagged images expire", () => {
  const box = appBox();
  const repository = box.findResources("AWS::ECR::Repository")[onlyId(box, "AWS::ECR::Repository")];
  assert.equal(repository?.DeletionPolicy, "Retain");
  assert.equal(repository?.UpdateReplacePolicy, "Retain");
  const { LifecyclePolicy, ...properties } = repository?.Properties ?? {};
  assert.deepEqual(properties, {
    RepositoryName: "fidant-signal",
    ImageTagMutability: "IMMUTABLE_WITH_EXCLUSION",
    ImageTagMutabilityExclusionFilters: [
      {
        ImageTagMutabilityExclusionFilterType: "WILDCARD",
        ImageTagMutabilityExclusionFilterValue: "live",
      },
    ],
  });
  assert.deepEqual(Object.keys(LifecyclePolicy), ["LifecyclePolicyText"]);
  assert.deepEqual(JSON.parse(LifecyclePolicy.LifecyclePolicyText), {
    rules: [
      {
        rulePriority: 1,
        selection: {
          tagStatus: "untagged",
          countType: "sinceImagePushed",
          countNumber: 7,
          countUnit: "days",
        },
        action: { type: "expire" },
      },
    ],
  });
});

function mailPause(box: Template) {
  const functions = Object.entries(box.findResources("AWS::Lambda::Function")).filter(([id]) =>
    id.startsWith("MailPause"),
  );
  assert.equal(functions.length, 1);
  const [id, fn] = functions[0] ?? [];
  return { id: id ?? "", properties: fn?.Properties };
}

test("SES bounce and complaint rates well below AWS's review thresholds pause mail and email the alert address", () => {
  const box = appBox();
  const notify = [alertTopic(box)];
  const pause = { "Fn::GetAtt": [mailPause(box).id, "Arn"] };
  assert.deepEqual(
    alarmsNamed(box, "Fidant SES reputation").map((alarm) => [
      alarm.AlarmName,
      alarm.Namespace,
      alarm.MetricName,
      alarm.Dimensions,
      alarm.ComparisonOperator,
      alarm.Threshold,
      alarm.TreatMissingData,
      alarm.AlarmActions,
      alarm.OKActions,
    ]),
    [
      [
        "Fidant SES reputation: bounce rate 2 % or more, mail paused",
        "AWS/SES",
        "Reputation.BounceRate",
        undefined,
        "GreaterThanOrEqualToThreshold",
        0.02,
        "ignore",
        [...notify, pause],
        notify,
      ],
      [
        "Fidant SES reputation: complaint rate 0.05 % or more, mail paused",
        "AWS/SES",
        "Reputation.ComplaintRate",
        undefined,
        "GreaterThanOrEqualToThreshold",
        0.0005,
        "ignore",
        [...notify, pause],
        notify,
      ],
    ],
  );
});

test("the mail pause may only turn off sending for the configuration set, and only the two SES alarms invoke it", () => {
  const box = appBox();
  const configSet = onlyId(box, "AWS::SES::ConfigurationSet");
  const { id, properties } = mailPause(box);
  assert.equal(properties.Runtime, "nodejs24.x");
  assert.equal(properties.Handler, "index.handler");
  assert.equal(properties.Timeout, 10);
  assert.deepEqual(properties.Environment.Variables, { CONFIGURATION_SET: { Ref: configSet } });
  const logGroup = properties.LoggingConfig.LogGroup.Ref;
  assert.equal(box.findResources("AWS::Logs::LogGroup")[logGroup]?.Properties.RetentionInDays, 30);
  const role = properties.Role["Fn::GetAtt"][0];
  assert.deepEqual(
    Object.values(box.findResources("AWS::IAM::Policy"))
      .filter((policy) => policy.Properties.Roles?.[0].Ref === role)
      .flatMap((policy) => policy.Properties.PolicyDocument.Statement),
    [
      {
        Action: "ses:PutConfigurationSetSendingOptions",
        Effect: "Allow",
        Resource: {
          "Fn::Join": [
            "",
            [
              "arn:",
              { Ref: "AWS::Partition" },
              `:ses:eu-north-1:${pocAccount}:configuration-set/`,
              { Ref: configSet },
            ],
          ],
        },
      },
    ],
  );
  const alarms = Object.entries(box.findResources("AWS::CloudWatch::Alarm"))
    .filter(([, alarm]) => String(alarm.Properties.AlarmName).startsWith("Fidant SES reputation"))
    .map(([alarmId]) => ({ "Fn::GetAtt": [alarmId, "Arn"] }));
  assert.equal(alarms.length, 2);
  assert.deepEqual(
    Object.values(box.findResources("AWS::Lambda::Permission"))
      .map((permission) => permission.Properties)
      .filter((permission) => permission.FunctionName["Fn::GetAtt"]?.[0] === id)
      .map((permission) => [permission.Action, permission.Principal, permission.SourceArn]),
    alarms.map((alarm) => [
      "lambda:InvokeFunction",
      "lambda.alarms.cloudwatch.amazonaws.com",
      alarm,
    ]),
  );
});

test("the mail pause turns off sending for fidant-mail and nothing else", async () => {
  const { properties } = mailPause(appBox());
  const sent: unknown[] = [];
  class PutConfigurationSetSendingOptionsCommand {
    input: unknown;
    constructor(input: unknown) {
      this.input = input;
    }
  }
  const fakeRequire = (name: string) => {
    assert.equal(name, "@aws-sdk/client-sesv2");
    return {
      SESv2Client: class {
        async send(command: { input: unknown }) {
          sent.push(command.input);
        }
      },
      PutConfigurationSetSendingOptionsCommand,
    };
  };
  const exports: { handler?: () => Promise<void> } = {};
  new Function("require", "exports", "process", properties.Code.ZipFile)(fakeRequire, exports, {
    env: { CONFIGURATION_SET: "fidant-mail" },
  });
  await exports.handler?.();
  assert.deepEqual(sent, [{ ConfigurationSetName: "fidant-mail", SendingEnabled: false }]);
});

test("the cap's box listing follows the next page token across pages", () => {
  const folder = new URL("./relay-cap/", import.meta.url);
  const asset = mkdtempSync(join(tmpdir(), "relay-cap-"));
  try {
    for (const file of readdirSync(folder).filter((name) => !name.endsWith(".test.ts"))) {
      copyFileSync(new URL(file, folder), join(asset, file));
    }
    const lightsail = `
export const requests = [];
export class GetInstancesCommand { constructor(input) { this.input = input; } }
export class GetInstanceMetricDataCommand {}
export class PutInstancePublicPortsCommand {}
export class LightsailClient {
  async send(command) {
    if (!(command instanceof GetInstancesCommand)) return { metricData: [] };
    requests.push(command.input.pageToken);
    return command.input.pageToken
      ? { instances: [{ name: "fidant-relay-sto-b" }] }
      : { instances: [{ name: "fidant-relay-sto-a" }], nextPageToken: "page-2" };
  }
}`;
    const ssm = `
export class GetParameterCommand {}
export class PutParameterCommand {}
export class SSMClient {
  async send(command) {
    if (command instanceof GetParameterCommand) throw Object.assign(new Error("none"), { name: "ParameterNotFound" });
    return {};
  }
}`;
    const sdks: [string, string][] = [
      ["client-lightsail", lightsail],
      ["client-ssm", ssm],
    ];
    for (const [sdk, source] of sdks) {
      const dir = join(asset, "node_modules", "@aws-sdk", sdk);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "package.json"), '{"type":"module","exports":"./index.js"}');
      writeFileSync(join(dir, "index.js"), source);
    }
    const script = `
const lines = [];
console.log = (line) => lines.push(line);
globalThis.fetch = async () => { throw new Error("offline"); };
Object.assign(process.env, {
  BOXES: JSON.stringify([{ box: "fidant-relay-sto-a", openPorts: [{ fromPort: 1, toPort: 1, protocol: "tcp" }], cappedPorts: [{ fromPort: 1, toPort: 1, protocol: "tcp" }] }]),
  ALLOWANCE_BYTES: "1000", BUDGET_USD: "1", USD_PER_GB: "1", RELAYS: '["sto"]', STATUS_URL: "https://example.test/status",
});
const { handler } = await import("./index.mjs");
const { requests } = await import("@aws-sdk/client-lightsail");
await handler();
process.stdout.write(JSON.stringify({ requests, lines }));`;
    const run = spawnSync(
      process.execPath,
      ["--no-experimental-detect-module", "--input-type=module", "-e", script],
      { cwd: asset, encoding: "utf8" },
    );
    const out = JSON.parse(run.stdout);
    assert.deepEqual(
      out.requests,
      [undefined, "page-2"].map((token) => token ?? null),
      run.stderr,
    );
    const counts = (out.lines as string[])
      .map((line) => JSON.parse(line))
      .filter((line) => "RelayBoxes" in line)
      .map((line) => line.RelayBoxes);
    assert.deepEqual(counts, [2]);
  } finally {
    rmSync(asset, { recursive: true, force: true });
  }
});

test("the cap's Lambda code loads the way Lambda loads it: no package.json, no syntax detection", () => {
  const folder = new URL("./relay-cap/", import.meta.url);
  const asset = mkdtempSync(join(tmpdir(), "relay-cap-"));
  try {
    for (const file of readdirSync(folder).filter((name) => !name.endsWith(".test.ts"))) {
      copyFileSync(new URL(file, folder), join(asset, file));
    }
    const stub = [
      "LightsailClient",
      "GetInstanceMetricDataCommand",
      "GetInstancesCommand",
      "PutInstancePublicPortsCommand",
      "SSMClient",
      "GetParameterCommand",
      "PutParameterCommand",
    ]
      .map((name) => `export class ${name} {}`)
      .join("\n");
    for (const sdk of ["client-lightsail", "client-ssm"]) {
      const dir = join(asset, "node_modules", "@aws-sdk", sdk);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "package.json"), '{"type":"module","exports":"./index.js"}');
      writeFileSync(join(dir, "index.js"), stub);
    }
    const loaded = spawnSync(
      process.execPath,
      [
        "--no-experimental-detect-module",
        "--input-type=module",
        "-e",
        "const { handler } = await import('./index.mjs'); console.log(typeof handler);",
      ],
      { cwd: asset, encoding: "utf8" },
    );
    assert.equal(loaded.stdout.trim(), "function", loaded.stderr);
  } finally {
    rmSync(asset, { recursive: true, force: true });
  }
});
