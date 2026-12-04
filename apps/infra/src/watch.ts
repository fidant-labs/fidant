import { CfnOutput, Duration, LegacyStackSynthesizer, Stack, type StackProps } from "aws-cdk-lib";
import * as cloudtrail from "aws-cdk-lib/aws-cloudtrail";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import { SnsAction } from "aws-cdk-lib/aws-cloudwatch-actions";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import type { Construct } from "constructs";

export type WatchStackProps = StackProps & { orgId: string; alertEmail: string };

export const trailName = "fidant-watch";

const anyOf = (names: string[]) => names.map((name) => `($.eventName = "${name}")`).join(" || ");

export type Watch = { name: string; metric: string; pattern: string; silent?: true };

export const watches: Watch[] = [
  {
    name: "Fidant AWS new stack",
    metric: "NewStack",
    pattern: `{ ($.eventSource = "cloudformation.amazonaws.com") && (${anyOf([
      "CreateStack",
      "CreateStackSet",
      "CreateStackInstances",
      "ImportStacksToStackSet",
    ])} || (($.eventName = "CreateChangeSet") && (($.requestParameters.changeSetType = "CREATE") || ($.requestParameters.changeSetType = "IMPORT") || ($.requestParameters.stackName NOT EXISTS)))) }`,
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
      "RunInstances",
      "CreateInstances*",
      "CreateContainerService*",
      "CreateCluster",
      "CreateService",
      "RegisterTaskDefinition",
      "RunTask",
      "StartTask",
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
      "OpenInstancePublicPorts",
      "PutInstancePublicPorts",
      "CreateInstanceSnapshot",
      "ExportSnapshot",
      "SendSSHPublicKey",
      "SendSerialConsoleSSHPublicKey",
      "CreateActivation",
      "StartSession",
      "SendCommand",
      "ExecuteCommand",
    ])} }`,
  },
  {
    name: "Fidant AWS data shared out",
    metric: "DataSharedOut",
    pattern: `{ ${anyOf([
      "PutBucketPolicy",
      "PutBucketReplication",
      "PutBucketInventoryConfiguration",
      "PutBucketNotification*",
      "PutBucketLogging",
      "Subscribe",
      "PutSubscriptionFilter",
      "PutAccountPolicy",
      "CreateDelivery",
      "PutDestination*",
      "CreateExportTask",
      "CreateApiDestination",
      "PutPermission",
      "CreateReceiptRule",
      "UpdateReceiptRule",
      "SetRepositoryPolicy",
      "PutReplicationConfiguration",
      "PutResourcePolicy",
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
      "CreateServiceSpecificCredential",
      "UploadSSHPublicKey",
      "UploadSigningCertificate",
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
    name: "Fidant AWS trail changed",
    metric: "TrailChanged",
    pattern: `{ ${anyOf([
      "StopLogging",
      "DeleteTrail",
      "UpdateTrail",
      "PutEventSelectors",
      "DisableAWSServiceAccess",
      "DeregisterDelegatedAdministrator",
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
    name: "Fidant AWS trail silent",
    metric: "TrailEvents",
    pattern: `{ $.eventVersion = "*" }`,
    silent: true,
  },
];

export class WatchStack extends Stack {
  constructor(scope: Construct, id: string, props: WatchStackProps) {
    // The management account has no CDK bootstrap; this synthesizer deploys with the CLI's own sign-in.
    super(scope, id, { ...props, synthesizer: new LegacyStackSynthesizer() });

    const trail = new cloudtrail.Trail(this, "Trail", {
      trailName,
      isOrganizationTrail: true,
      orgId: props.orgId,
      managementEvents: cloudtrail.ReadWriteType.ALL,
      sendToCloudWatchLogs: true,
      cloudWatchLogsRetention: logs.RetentionDays.THREE_MONTHS,
      bucket: new s3.Bucket(this, "TrailBucket", {
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        enforceSSL: true,
        lifecycleRules: [{ expiration: Duration.days(90) }],
      }),
    });

    const topic = new sns.Topic(this, "Alerts", { displayName: "Fidant AWS" });
    topic.addSubscription(new EmailSubscription(props.alertEmail));
    const notify = new SnsAction(topic);

    const logGroup = trail.logGroup;
    if (!logGroup) {
      throw new Error("The trail has no log group.");
    }
    for (const { name, metric, pattern, silent } of watches) {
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
