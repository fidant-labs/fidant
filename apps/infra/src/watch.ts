import { CfnOutput, Duration, LegacyStackSynthesizer, Stack, type StackProps } from "aws-cdk-lib";
import * as cloudtrail from "aws-cdk-lib/aws-cloudtrail";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import { SnsAction } from "aws-cdk-lib/aws-cloudwatch-actions";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import type { Construct } from "constructs";
import { bootstrapStacks } from "./ci.ts";
import { relayCapRoleName, releaseRoleName } from "./config.ts";

export type WatchStackProps = StackProps & {
  orgId: string;
  alertEmail: string;
  members: string[];
};

const trailName = "fidant-watch";

const serviceWatches: {
  name: string;
  metric: string;
  services: string[];
  routineCalls?: string[];
  everyCaller?: true;
}[] = [
  {
    name: "Fidant AWS write to a site service",
    metric: "WriteToSiteService",
    services: [
      "acm",
      "cloudfront",
      "elasticloadbalancing",
      "pricingplanmanager",
      "route53",
      "wafv2",
    ],
  },
  {
    name: "Fidant AWS write to a compute service",
    metric: "WriteToComputeService",
    services: ["cloudformation", "ec2", "ecs", "lambda", "lightsail", "ssm"],
    routineCalls: [
      "CreateChangeSet",
      "ExecuteChangeSet",
      "DeleteChangeSet",
      "TaskCreated",
      "NetworkInterfaceAttachmentCompleted",
    ],
  },
  {
    name: "Fidant AWS write to a data service",
    metric: "WriteToDataService",
    services: ["ecr", "kms", "s3", "secretsmanager"],
    routineCalls: ["GetAuthorizationToken", "SynchronizeMultiRegionKey"],
  },
  {
    name: "Fidant AWS write to an alarm, log or mail service",
    metric: "WriteToAlarmService",
    services: ["events", "logs", "monitoring", "ses", "sns"],
    routineCalls: ["CreateLogStream"],
    everyCaller: true,
  },
  {
    name: "Fidant AWS write to IAM",
    metric: "WriteToIam",
    services: ["iam"],
    everyCaller: true,
  },
];

export const usedServices = serviceWatches.flatMap(({ services }) => services).sort();

const routineCallers = (poc: string) =>
  [
    releaseRoleName,
    relayCapRoleName,
    "aws-service-role/ecs.amazonaws.com/AWSServiceRoleForECS",
    "aws-service-role/elasticloadbalancing.amazonaws.com/AWSServiceRoleForElasticLoadBalancing",
  ].map((role) => `arn:aws:iam::${poc}:role/${role}`);

export const ownStacks: Record<"dns" | "poc" | "mgmt", Record<string, string[]>> = {
  dns: { "eu-north-1": ["FidantDns", "FidantCi"], "us-east-1": ["FidantDnssec"] },
  poc: {
    "eu-north-1": [
      "FidantCi",
      "FidantApp",
      "FidantSignalCerts",
      "FidantPagesBucket",
      "FidantSignal",
    ],
    "us-east-1": ["FidantPagesCerts", "FidantPages"],
  },
  mgmt: { "eu-north-1": ["FidantOrg", "FidantWatch"] },
};

const anyOf = (values: string[], field = "eventName") =>
  values.map((value) => `($.${field} = "${value}")`).join(" || ");

const noneIn = (values: string[], field = "$.eventName") =>
  values.map((value) => `(${field} != "${value}")`).join(" && ");

const noneOf = (stacks: string[]) => noneIn(stacks, "$.requestParameters.stackName");

const notOwn = (stacks: Record<string, string[]>) =>
  Object.entries(stacks)
    .map(([region, names]) => `(($.awsRegion != "${region}") || (${noneOf(names)}))`)
    .join(" && ");

const newStackIn = (account: string, stacks: Record<string, string[]>) =>
  `{ ($.eventSource = "cloudformation.amazonaws.com") && ($.eventName = "CreateChangeSet") && ($.recipientAccountId = "${account}") && ${notOwn(stacks)} && ${noneOf(bootstrapStacks)} }`;

const issuer = "$.userIdentity.sessionContext.sessionIssuer.userName";
const issuerArn = "$.userIdentity.sessionContext.sessionIssuer.arn";

const changedByUpdateService = [
  "desiredCount >= 0",
  'taskDefinition = "*"',
  'networkConfiguration.awsvpcConfiguration.subnets[0] = "*"',
  'loadBalancers[0].targetGroupArn = "*"',
]
  .map((test) => `($.requestParameters.${test})`)
  .join(" || ");

type Watch = { name: string; metric: string; pattern: string; silent?: true };

export function watches(members: string[]): Watch[] {
  const [dns = "", poc = ""] = members;
  return [
    {
      name: "Fidant AWS new stack",
      metric: "NewStack",
      pattern: `{ ($.eventSource = "cloudformation.amazonaws.com") && (${anyOf([
        "CreateStack",
        "CreateStackSet",
        "CreateStackInstances",
        "ImportStacksToStackSet",
        "DeleteStack",
      ])} || (($.eventName = "CreateChangeSet") && (($.requestParameters.stackName NOT EXISTS) || ((($.recipientAccountId NOT EXISTS) || (($.recipientAccountId != "${dns}") && ($.recipientAccountId != "${poc}"))) && ${notOwn(ownStacks.mgmt)})))) }`,
    },
    {
      name: "Fidant AWS new stack in fidant-dns",
      metric: "NewStackInDns",
      pattern: newStackIn(dns, ownStacks.dns),
    },
    {
      name: "Fidant AWS new stack in fidant-poc",
      metric: "NewStackInPoc",
      pattern: newStackIn(poc, ownStacks.poc),
    },
    {
      name: "Fidant AWS code or box created",
      metric: "CodeOrBoxCreated",
      pattern: `{ ${anyOf([
        "CreateFunction*",
        "UpdateFunction*",
        "AddPermission*",
        "CreateEventSourceMapping*",
        "PutRule",
        "PutTargets",
        "CreateSchedule",
        "UpdateSchedule",
        "RunInstances",
        "CreateFleet",
        "RequestSpot*",
        "CreateAutoScalingGroup",
        "CreateLaunchTemplate*",
        "CreateInstances*",
        "CreateContainerService*",
        "CreateCluster",
        "CreateService",
        "RegisterTaskDefinition",
        "RunTask",
        "StartTask",
      ])} || (($.eventName = "UpdateService") && (${changedByUpdateService})) }`,
    },
    {
      name: "Fidant AWS API, automation or hook created",
      metric: "ApiOrAutomationCreated",
      pattern: `{ ${anyOf([
        "CreateRestApi",
        "ImportRestApi",
        "PutRestApi",
        "PutIntegration",
        "CreateApi",
        "ImportApi",
        "CreateIntegration*",
        "UpdateIntegration*",
        "CreateAssociation*",
        "UpdateAssociation",
        "CreateDocument",
        "UpdateDocument*",
        "RegisterTaskWithMaintenanceWindow",
        "StartAutomationExecution",
        "RegisterType",
        "ActivateType",
        "SetTypeConfiguration",
        "SetTypeDefaultVersion",
      ])} }`,
    },
    {
      name: "Fidant AWS box access opened",
      metric: "BoxAccessOpened",
      pattern: `{ ${anyOf([
        "GetInstanceAccessDetails",
        "DownloadDefaultKeyPair",
        "CreateKeyPair",
        "ImportKeyPair",
        "CreateInstanceSnapshot",
        "CreateDiskSnapshot",
        "CreateInstancesFromSnapshot",
        "CreateDiskFromSnapshot",
        "CopySnapshot",
        "ExportSnapshot",
        "EnableAddOn",
        "SendSSHPublicKey",
        "SendSerialConsoleSSHPublicKey",
        "CreateActivation",
        "StartSession",
        "SendCommand",
        "ExecuteCommand",
      ])} }`,
    },
    {
      name: "Fidant AWS box ports or relay cap role changed",
      metric: "BoxPortsOrCapRoleChanged",
      pattern: `{ ((${anyOf([
        "PutInstancePublicPorts",
        "OpenInstancePublicPorts",
        "CloseInstancePublicPorts",
      ])}) && ((${issuer} NOT EXISTS) || (${issuer} != "${relayCapRoleName}"))) || (($.eventSource = "iam.amazonaws.com") && ($.requestParameters.roleName = "${relayCapRoleName}") && ($.eventName != "Get*") && ($.eventName != "List*")) }`,
    },
    {
      name: "Fidant AWS data shared out",
      metric: "DataSharedOut",
      pattern: `{ ${anyOf([
        "PutBucketPolicy",
        "PutBucketReplication",
        "PutBucketInventoryConfiguration",
        "PutBucketNotification*",
        "Subscribe",
        "SetTopicAttributes",
        "SetQueueAttributes",
        "CreateApiDestination",
        "PutPermission",
        "CreateReceiptRule",
        "UpdateReceiptRule",
        "PutIdentityPolicy",
        "CreateEmailIdentityPolicy",
        "UpdateEmailIdentityPolicy",
        "SetRepositoryPolicy",
        "PutReplicationConfiguration",
        "PutResourcePolicy",
      ])} }`,
    },
    {
      name: "Fidant AWS logs shared out",
      metric: "LogsSharedOut",
      pattern: `{ ${anyOf([
        "PutBucketLogging",
        "PutSubscriptionFilter",
        "PutAccountPolicy",
        "CreateDelivery",
        "PutDelivery*",
        "PutDestination*",
        "CreateExportTask",
        "CreateScheduledQuery",
        "UpdateScheduledQuery",
        "CreateLink",
        "UpdateLink",
        "ModifyLoadBalancerAttributes",
        "CreateFlowLogs",
        "PutLoggingConfiguration",
      ])} }`,
    },
    {
      name: "Fidant AWS site or name changed",
      metric: "SiteOrNameChanged",
      pattern: `{ ${anyOf([
        "ChangeResourceRecordSets",
        "CreateTrafficPolicyInstance",
        "UpdateTrafficPolicyInstance",
        "DisableHostedZoneDNSSEC",
        "DeactivateKeySigningKey",
        "DeleteKeySigningKey",
        "CreateDistribution*",
        "CopyDistribution",
        "UpdateDistribution*",
        "UpdateDomainAssociation",
        "AssociateAlias",
        "AssociateDistribution*",
        "UpdateWebACL",
        "UpdateRuleGroup",
        "AssociateWebACL",
        "RequestCertificate",
        "ExportCertificate",
        "CreateAcme*",
        "ModifyListener",
        "CreateRule",
        "ModifyRule",
        "CreateVpcPeeringConnection",
        "AcceptVpcPeeringConnection",
        "CreateRoute",
      ])} }`,
    },
    {
      name: "Fidant AWS identity changed",
      metric: "IdentityChanged",
      pattern: `{ ($.eventSource = "iam.amazonaws.com") && (${anyOf([
        "CreateUser",
        "CreateLoginProfile",
        "UpdateLoginProfile",
        "CreateAccessKey",
        "UpdateAccessKey",
        "*ServiceSpecificCredential",
        "Up*SSHPublicKey",
        "Up*SigningCertificate",
        "UpdateAssumeRolePolicy",
        "CreatePolicyVersion",
        "SetDefaultPolicyVersion",
        "PutRolePermissionsBoundary",
        "DeleteRolePermissionsBoundary",
        "PutUserPermissionsBoundary",
        "DeleteUserPermissionsBoundary",
        "CreateOpenIDConnectProvider",
        "AddClientIDToOpenIDConnectProvider",
        "CreateSAMLProvider",
        "UpdateSAMLProvider",
      ])} || (($.eventName = "CreateRole") && ($.requestParameters.permissionsBoundary NOT EXISTS))) }`,
    },
    {
      name: "Fidant AWS Identity Center changed",
      metric: "IdentityCenterChanged",
      pattern: `{ (${anyOf(["sso*", "identity*", "account-access*"], "eventSource")}) && (${anyOf([
        "Add*",
        "Associate*",
        "Attach*",
        "Complete*",
        "Create*",
        "Delete*",
        "Detach*",
        "Disable*",
        "Disassociate*",
        "Enable*",
        "Import*",
        "Patch*",
        "Provision*",
        "Put*",
        "Remove*",
        "StartSSO",
        "Update*",
      ])}) && ($.eventName != "CreateToken*") }`,
    },
    {
      name: "Fidant AWS trail changed",
      metric: "TrailChanged",
      pattern: `{ ${anyOf([
        "CreateTrail",
        "StopLogging",
        "DeleteTrail",
        "UpdateTrail",
        "PutEventSelectors",
        "DisableAWSServiceAccess",
        "Register*DelegatedAdmin*",
        "Deregister*DelegatedAdmin*",
        "RemoveAccountFromOrganization",
        "LeaveOrganization",
      ])} }`,
    },
    {
      name: "Fidant AWS write outside eu-north-1 and us-east-1",
      metric: "WriteOutsideRegions",
      pattern: `{ ($.readOnly IS FALSE) && ($.awsRegion != "eu-north-1") && ($.awsRegion != "us-east-1") }`,
    },
    {
      name: "Fidant AWS write to an unused service",
      metric: "WriteToUnusedService",
      pattern: `{ ($.readOnly IS FALSE) && (${anyOf(members, "recipientAccountId")}) && ${noneIn(
        usedServices.map((service) => `${service}.*`),
        "$.eventSource",
      )} }`,
    },
    ...serviceWatches.map(({ name, metric, services, routineCalls, everyCaller }) => ({
      name,
      metric,
      pattern: `{ ${[
        "($.readOnly IS FALSE)",
        `(${anyOf(
          services.map((service) => `${service}.*`),
          "eventSource",
        )})`,
        ...(everyCaller
          ? []
          : [`((${issuerArn} NOT EXISTS) || (${noneIn(routineCallers(poc), issuerArn)}))`]),
        ...(routineCalls ? [noneIn(routineCalls)] : []),
      ].join(" && ")} }`,
    })),
    {
      name: "Fidant AWS trail silent",
      metric: "TrailEvents",
      pattern: `{ ($.eventVersion = "*") }`,
      silent: true,
    },
  ];
}

export class WatchStack extends Stack {
  constructor(scope: Construct, id: string, props: WatchStackProps) {
    // The management account has no CDK bootstrap; this synthesizer deploys with the CLI's own sign-in.
    super(scope, id, { ...props, synthesizer: new LegacyStackSynthesizer() });

    const bucket = new s3.Bucket(this, "TrailBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      lifecycleRules: [{ expiration: Duration.days(90) }],
    });
    bucket.addToResourcePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.DENY,
        principals: [new iam.ServicePrincipal("cloudtrail.amazonaws.com")],
        actions: ["s3:GetBucketAcl", "s3:PutObject"],
        resources: [bucket.bucketArn, bucket.arnForObjects("*")],
        conditions: {
          StringNotEquals: {
            "aws:SourceArn": this.formatArn({
              service: "cloudtrail",
              resource: "trail",
              resourceName: trailName,
            }),
          },
        },
      }),
    );
    const trail = new cloudtrail.Trail(this, "Trail", {
      trailName,
      isOrganizationTrail: true,
      orgId: props.orgId,
      managementEvents: cloudtrail.ReadWriteType.ALL,
      sendToCloudWatchLogs: true,
      cloudWatchLogsRetention: logs.RetentionDays.THREE_MONTHS,
      bucket,
    });

    const topic = new sns.Topic(this, "Alerts", { displayName: "Fidant AWS" });
    topic.addSubscription(new EmailSubscription(props.alertEmail));
    const notify = new SnsAction(topic);

    const logGroup = trail.logGroup;
    if (!logGroup) {
      throw new Error("The trail has no log group.");
    }
    for (const { name, metric, pattern, silent } of watches(props.members)) {
      const filter = logGroup.addMetricFilter(name, {
        filterName: name,
        filterPattern: logs.FilterPattern.literal(pattern),
        metricNamespace: "Fidant",
        metricName: metric,
        metricValue: "1",
      });
      const alarm = new cloudwatch.Alarm(this, `${name} alarm`, {
        alarmName: name,
        metric: filter.metric({
          statistic: "Sum",
          period: silent ? Duration.hours(1) : Duration.minutes(5),
        }),
        threshold: 1,
        evaluationPeriods: silent ? 3 : 1,
        comparisonOperator: silent
          ? cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD
          : cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        treatMissingData: silent
          ? cloudwatch.TreatMissingData.BREACHING
          : cloudwatch.TreatMissingData.NOT_BREACHING,
      });
      alarm.addAlarmAction(notify);
      alarm.addOkAction(notify);
    }

    new CfnOutput(this, "LogGroupName", { value: logGroup.logGroupName });
    new CfnOutput(this, "TopicArn", { value: topic.topicArn });
  }
}
