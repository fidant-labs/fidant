import { fileURLToPath } from "node:url";
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import { LambdaAction, SnsAction } from "aws-cdk-lib/aws-cloudwatch-actions";
import * as ecr from "aws-cdk-lib/aws-ecr";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as ses from "aws-cdk-lib/aws-ses";
import * as sesActions from "aws-cdk-lib/aws-ses-actions";
import * as sns from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import * as cr from "aws-cdk-lib/custom-resources";
import type { Construct } from "constructs";
import {
  boxAllowanceBytes,
  imageRepository,
  mailDomain,
  overageUsdPerGb,
  relayCapRoleName,
  relayCertDays,
  relayKeyReturns,
  relayOverageBudgetUsd,
  relays,
  requestAddress,
  requestDomain,
  signalCluster,
  signalConnectionsWarning,
  signalFull,
  signalName,
  signalService,
  signals,
} from "./config.ts";
import { RelayBox, ports as relayBoxPorts } from "./relay.ts";

export type BoxStackProps = StackProps & { alertEmail: string };

export class BoxStack extends Stack {
  constructor(scope: Construct, id: string, props: BoxStackProps) {
    super(scope, id, props);

    new ecr.Repository(this, "SignalImages", {
      repositoryName: imageRepository,
      // Commit and inputs tags never move; only live does.
      imageTagMutability: ecr.TagMutability.IMMUTABLE_WITH_EXCLUSION,
      imageTagMutabilityExclusionFilters: [ecr.ImageTagMutabilityExclusionFilter.wildcard("live")],
      lifecycleRules: [{ tagStatus: ecr.TagStatus.UNTAGGED, maxImageAge: Duration.days(7) }],
    });

    const keyPairs = new lambda.Function(this, "RelayKeyPair", {
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: lambda.Code.fromAsset(fileURLToPath(new URL("./relay-key-pair/", import.meta.url)), {
        exclude: ["*.test.ts"],
      }),
      timeout: Duration.minutes(2),
      retryAttempts: 0,
      logGroup: new logs.LogGroup(this, "RelayKeyPairLogs", {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
    });
    keyPairs.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["lightsail:GetKeyPair", "lightsail:ImportKeyPair"],
        // IAM gives these two actions no resource type, so only "*" matches them.
        resources: ["*"],
      }),
    );
    keyPairs.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["lightsail:DeleteKeyPair"],
        resources: [
          this.formatArn({ service: "lightsail", resource: "KeyPair", resourceName: "*" }),
        ],
      }),
    );

    const relayBoxes = relays.map(
      (relay) =>
        new RelayBox(this, `Relay-${relay.id}`, {
          relayId: relay.id,
          keyPairService: keyPairs.functionArn,
        }),
    );

    const capBoxes = relayBoxes.map((relay) => ({
      instance: relay.instance,
      openPorts: relayBoxPorts,
      cappedPorts: relayBoxPorts.filter((port) => port.fromPort === 22 || port.fromPort === 80),
    }));
    const poolBytes = boxAllowanceBytes * capBoxes.length;

    const fn = new lambda.Function(this, "RelayCap", {
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: lambda.Code.fromAsset(fileURLToPath(new URL("./relay-cap/", import.meta.url)), {
        exclude: ["*.test.ts"],
      }),
      timeout: Duration.seconds(30),
      retryAttempts: 0,
      logGroup: new logs.LogGroup(this, "RelayCapLogs", {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
      environment: {
        BOXES: this.toJsonString(
          capBoxes.map(({ instance, openPorts, cappedPorts }) => ({
            box: instance.ref,
            openPorts,
            cappedPorts,
          })),
        ),
        ALLOWANCE_BYTES: String(poolBytes),
        BUDGET_USD: String(relayOverageBudgetUsd),
        USD_PER_GB: String(overageUsdPerGb),
        RELAYS: JSON.stringify(relays.map((relay) => relay.id)),
        STATUS_URL: `https://${signalName(signals[0]?.id ?? "")}/relay-status`,
      },
    });
    (fn.role?.node.defaultChild as iam.CfnRole).roleName = relayCapRoleName;
    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["lightsail:GetInstanceMetricData", "lightsail:GetInstances"],
        // Lightsail has no resource-level permissions for these actions, so they only match "*".
        resources: ["*"],
      }),
    );
    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["lightsail:PutInstancePublicPorts"],
        resources: capBoxes.map(({ instance }) => instance.attrInstanceArn),
      }),
    );
    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParameter", "ssm:PutParameter"],
        resources: [
          this.formatArn({
            service: "ssm",
            resource: "parameter",
            resourceName: "fidant/relay-cap",
          }),
        ],
      }),
    );
    new events.Rule(this, "RelayCapSchedule", {
      schedule: events.Schedule.rate(Duration.minutes(5)),
      targets: [new targets.LambdaFunction(fn, { retryAttempts: 0 })],
    });

    const siteCheck = new lambda.Function(this, "SiteCheck", {
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: lambda.Code.fromAsset(fileURLToPath(new URL("./site-check/", import.meta.url)), {
        exclude: ["*.test.ts"],
      }),
      timeout: Duration.seconds(30),
      retryAttempts: 0,
      logGroup: new logs.LogGroup(this, "SiteCheckLogs", {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
    });
    new events.Rule(this, "SiteCheckSchedule", {
      schedule: events.Schedule.rate(Duration.hours(1)),
      targets: [new targets.LambdaFunction(siteCheck, { retryAttempts: 0 })],
    });

    const configurationSet = new ses.ConfigurationSet(this, "MailConfig", {
      configurationSetName: "fidant-mail",
      tlsPolicy: ses.ConfigurationSetTlsPolicy.REQUIRE,
      disableSuppressionList: true,
      maxDeliveryDuration: Duration.minutes(15),
    });
    const feedback = new sns.Topic(this, "MailFeedback");
    configurationSet.addEventDestination("Feedback", {
      destination: ses.EventDestination.snsTopic(feedback),
      events: [ses.EmailSendingEvent.BOUNCE, ses.EmailSendingEvent.COMPLAINT],
    });
    const identity = new ses.EmailIdentity(this, "MailIdentity", {
      identity: ses.Identity.domain(mailDomain),
      configurationSet,
      mailFromDomain: `bounce.${mailDomain}`,
    });
    const { policyDependable } = feedback.addToResourcePolicy(
      new iam.PolicyStatement({
        actions: ["sns:Publish"],
        resources: [feedback.topicArn],
        principals: [new iam.ServicePrincipal("ses.amazonaws.com")],
        conditions: {
          StringEquals: {
            "AWS:SourceAccount": this.account,
            "AWS:SourceArn": identity.emailIdentityArn,
          },
        },
      }),
    );
    const settingsLogs = new logs.LogGroup(this, "MailSettingsLogs", {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    let previous: Construct = identity;
    for (const [id, action, parameters] of [
      [
        "MailBounceTopic",
        "SetIdentityNotificationTopic",
        { Identity: mailDomain, NotificationType: "Bounce", SnsTopic: feedback.topicArn },
      ],
      [
        "MailComplaintTopic",
        "SetIdentityNotificationTopic",
        { Identity: mailDomain, NotificationType: "Complaint", SnsTopic: feedback.topicArn },
      ],
      [
        "MailForwardingOff",
        "SetIdentityFeedbackForwardingEnabled",
        { Identity: mailDomain, ForwardingEnabled: false },
      ],
    ] as const) {
      const call = {
        service: "SES",
        action,
        parameters,
        physicalResourceId: cr.PhysicalResourceId.of(id),
      };
      const setting = new cr.AwsCustomResource(this, id, {
        onCreate: call,
        onUpdate: call,
        // These SES actions take no resource ARN in IAM, so only "*" matches them.
        policy: cr.AwsCustomResourcePolicy.fromStatements([
          new iam.PolicyStatement({ actions: [`ses:${action}`], resources: ["*"] }),
        ]),
        installLatestAwsSdk: false,
        logGroup: settingsLogs,
      });
      setting.node.addDependency(previous, ...(policyDependable ? [policyDependable] : []));
      previous = setting;
    }
    const configurationSetArn = this.formatArn({
      service: "ses",
      resource: "configuration-set",
      resourceName: configurationSet.configurationSetName,
    });
    new iam.User(this, "MailUser", { userName: "fidant-mail" }).addToPolicy(
      new iam.PolicyStatement({
        actions: ["ses:SendRawEmail"],
        resources: [identity.emailIdentityArn, configurationSetArn],
      }),
    );
    // Turns sending off when a reputation alarm fires. Nothing turns it back on automatically.
    const mailPause = new lambda.Function(this, "MailPause", {
      runtime: lambda.Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: lambda.Code.fromInline(
        [
          'const { SESv2Client, PutConfigurationSetSendingOptionsCommand } = require("@aws-sdk/client-sesv2");',
          "exports.handler = async () => {",
          "  await new SESv2Client({}).send(",
          "    new PutConfigurationSetSendingOptionsCommand({",
          "      ConfigurationSetName: process.env.CONFIGURATION_SET,",
          "      SendingEnabled: false,",
          "    }),",
          "  );",
          "};",
        ].join("\n"),
      ),
      timeout: Duration.seconds(10),
      logGroup: new logs.LogGroup(this, "MailPauseLogs", {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
      environment: { CONFIGURATION_SET: configurationSet.configurationSetName },
    });
    mailPause.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ses:PutConfigurationSetSendingOptions"],
        resources: [configurationSetArn],
      }),
    );
    const requestIdentity = new ses.EmailIdentity(this, "RequestIdentity", {
      identity: ses.Identity.domain(requestDomain),
    });
    const requestBucketName = `fidant-relay-requests-${this.account}`;
    const requests = new s3.Bucket(this, "Requests", {
      bucketName: requestBucketName,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [
        { expiration: Duration.days(30), abortIncompleteMultipartUploadAfter: Duration.days(1) },
      ],
      removalPolicy: RemovalPolicy.RETAIN_ON_UPDATE_OR_DELETE,
    });
    new CfnOutput(this, "RequestBucket", { value: requests.bucketName });
    const requestAlerts = new sns.Topic(this, "RequestAlerts", {
      displayName: "Fidant relay requests",
    });
    requestAlerts.addSubscription(new EmailSubscription(props.alertEmail));
    const { policyDependable: requestAlertsPolicy } = requestAlerts.addToResourcePolicy(
      new iam.PolicyStatement({
        actions: ["sns:Publish"],
        resources: [requestAlerts.topicArn],
        principals: [new iam.ServicePrincipal("s3.amazonaws.com")],
        conditions: {
          StringEquals: {
            "AWS:SourceAccount": this.account,
            "AWS:SourceArn": `arn:aws:s3:::${requestBucketName}`,
          },
        },
      }),
    );
    (requests.node.defaultChild as s3.CfnBucket).notificationConfiguration = {
      topicConfigurations: [
        {
          event: "s3:ObjectCreated:*",
          filter: { s3Key: { rules: [{ name: "prefix", value: "mail/" }] } },
          topic: requestAlerts.topicArn,
        },
      ],
    };
    requests.node.addDependency(...(requestAlertsPolicy ? [requestAlertsPolicy] : []));
    const requestRules = new ses.ReceiptRuleSet(this, "RequestRules", {
      receiptRuleSetName: "fidant-relay-requests",
      rules: [
        {
          recipients: [requestAddress],
          scanEnabled: true,
          actions: [new sesActions.S3({ bucket: requests, objectKeyPrefix: "mail/" })],
        },
      ],
    });
    const setActive = { service: "SES", action: "SetActiveReceiptRuleSet" };
    const activate = {
      ...setActive,
      parameters: { RuleSetName: requestRules.receiptRuleSetName },
      physicalResourceId: cr.PhysicalResourceId.of("RequestRulesActive"),
    };
    new cr.AwsCustomResource(this, "RequestRulesActive", {
      onCreate: activate,
      onUpdate: activate,
      onDelete: setActive,
      // SetActiveReceiptRuleSet takes no resource ARN in IAM, so only "*" matches it.
      policy: cr.AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({ actions: ["ses:SetActiveReceiptRuleSet"], resources: ["*"] }),
      ]),
      installLatestAwsSdk: false,
      logGroup: settingsLogs,
    });

    for (const [prefix, dkimIdentity] of [
      ["Dkim", identity],
      ["RequestDkim", requestIdentity],
    ] as const) {
      for (const [index, record] of dkimIdentity.dkimRecords.entries()) {
        new CfnOutput(this, `${prefix}${index + 1}`, {
          value: `${record.name} CNAME ${record.value}`,
        });
      }
    }

    const topic = new sns.Topic(this, "Alerts", { displayName: "Fidant relay" });
    topic.addSubscription(new EmailSubscription(props.alertEmail));
    const notify = new SnsAction(topic);
    const monthBytes = new cloudwatch.Metric({
      namespace: "Fidant",
      metricName: "RelayMonthBytes",
      dimensionsMap: { Service: "relay" },
      statistic: cloudwatch.Stats.MAXIMUM,
      period: Duration.minutes(5),
    });
    const monthOverage = new cloudwatch.Metric({
      namespace: "Fidant",
      metricName: "RelayMonthOverageUsd",
      dimensionsMap: { Service: "relay" },
      statistic: cloudwatch.Stats.MAXIMUM,
      period: Duration.minutes(5),
    });
    const alarms = [
      new cloudwatch.Alarm(this, "RelayWarn", {
        alarmName: "Fidant relay traffic past 80 % of the allowance",
        metric: monthBytes,
        threshold: 0.8 * poolBytes,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cloudwatch.TreatMissingData.IGNORE,
      }),
      new cloudwatch.Alarm(this, "RelayCapped", {
        alarmName: "Fidant relay stopped: overage budget reached",
        metric: monthOverage,
        threshold: relayOverageBudgetUsd,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cloudwatch.TreatMissingData.IGNORE,
      }),
      new cloudwatch.Alarm(this, "RelayCapFailing", {
        alarmName: "Fidant relay cap failing",
        metric: fn.metricErrors({ period: Duration.minutes(5) }),
        threshold: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 3,
        datapointsToAlarm: 3,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, "SiteCheckStopped", {
        alarmName: "Fidant site check has stopped",
        metric: siteCheck.metricErrors({
          statistic: cloudwatch.Stats.MINIMUM,
          period: Duration.hours(1),
        }),
        threshold: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 6,
        datapointsToAlarm: 6,
        treatMissingData: cloudwatch.TreatMissingData.BREACHING,
      }),
      new cloudwatch.Alarm(this, "RelayKeyWentBack", {
        alarmName: "Fidant relay key went back",
        metric: new cloudwatch.Metric({
          namespace: relayKeyReturns.metricNamespace,
          metricName: relayKeyReturns.metricName,
          statistic: cloudwatch.Stats.SUM,
          period: Duration.minutes(5),
        }),
        threshold: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      ...relays.map(
        (relay) =>
          new cloudwatch.Alarm(this, `RelayCertExpiring-${relay.id}`, {
            alarmName: `Fidant relay ${relay.id} TLS certificate has under 14 days left`,
            metric: new cloudwatch.Metric({
              namespace: relayCertDays.metricNamespace,
              metricName: relayCertDays.metricName,
              dimensionsMap: { Relay: relay.id },
              statistic: cloudwatch.Stats.MINIMUM,
              period: Duration.minutes(1),
            }),
            threshold: 14,
            comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
            evaluationPeriods: 1,
            treatMissingData: cloudwatch.TreatMissingData.IGNORE,
          }),
      ),
      ...relays.map(
        (relay) =>
          new cloudwatch.Alarm(this, `RelayBoxes-${relay.id}`, {
            alarmName: `Fidant relay ${relay.id} has more than one box, or no box count`,
            metric: new cloudwatch.Metric({
              namespace: "Fidant",
              metricName: "RelayBoxes",
              dimensionsMap: { Relay: relay.id },
              statistic: cloudwatch.Stats.MINIMUM,
              period: Duration.minutes(5),
            }),
            threshold: 1,
            comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
            evaluationPeriods: 12,
            datapointsToAlarm: 12,
            treatMissingData: cloudwatch.TreatMissingData.BREACHING,
          }),
      ),
      ...[
        ...relays.map((relay) => ({
          id: `RelayUnavailable-${relay.id}`,
          alarmName: `Fidant relay ${relay.id} unavailable`,
          metricName: "RelayUp",
          dimensionsMap: { Relay: relay.id },
        })),
        {
          id: "RelayStatusUnreachable",
          alarmName: "Fidant relay status unreachable",
          metricName: "RelayStatusOk",
          dimensionsMap: { Service: "relay" },
        },
      ].map(
        ({ id, alarmName, metricName, dimensionsMap }) =>
          new cloudwatch.Alarm(this, id, {
            alarmName,
            metric: new cloudwatch.Metric({
              namespace: "Fidant",
              metricName,
              dimensionsMap,
              statistic: cloudwatch.Stats.MAXIMUM,
              period: Duration.minutes(5),
            }),
            threshold: 1,
            comparisonOperator: cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
            evaluationPeriods: 2,
            datapointsToAlarm: 2,
            treatMissingData: cloudwatch.TreatMissingData.IGNORE,
          }),
      ),
      new cloudwatch.Alarm(this, "SignalConnections", {
        alarmName: "Fidant signaling nears its connection limit",
        // A query, because the LoadBalancer dimension's value ends in an ID that only FidantSignal knows.
        metric: new cloudwatch.MathExpression({
          expression:
            'SELECT SUM(ActiveConnectionCount) FROM SCHEMA("AWS/ApplicationELB", LoadBalancer)',
          period: Duration.minutes(1),
        }),
        threshold: signalConnectionsWarning,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 5,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, "SignalCpu", {
        alarmName: "Fidant signaling CPU at 60 % or more",
        metric: new cloudwatch.Metric({
          namespace: "AWS/ECS",
          metricName: "CPUUtilization",
          dimensionsMap: { ClusterName: signalCluster, ServiceName: signalService },
          statistic: cloudwatch.Stats.AVERAGE,
          period: Duration.minutes(5),
        }),
        threshold: 60,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 3,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
      new cloudwatch.Alarm(this, "SignalFull", {
        alarmName: "Fidant signaling full, connections refused",
        metric: new cloudwatch.Metric({
          namespace: signalFull.metricNamespace,
          metricName: signalFull.metricName,
          statistic: cloudwatch.Stats.SUM,
          period: Duration.minutes(5),
        }),
        threshold: 1,
        comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
        evaluationPeriods: 1,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      }),
    ];
    const mailAlarms = (
      [
        ["BounceRate", "bounce rate 2 % or more, mail paused", 0.02],
        ["ComplaintRate", "complaint rate 0.05 % or more, mail paused", 0.0005],
      ] as const
    ).map(
      ([name, label, threshold]) =>
        new cloudwatch.Alarm(this, `Mail${name}`, {
          alarmName: `Fidant SES reputation: ${label}`,
          metric: new cloudwatch.Metric({
            namespace: "AWS/SES",
            metricName: `Reputation.${name}`,
            statistic: cloudwatch.Stats.MAXIMUM,
            period: Duration.hours(1),
          }),
          threshold,
          comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
          evaluationPeriods: 1,
          treatMissingData: cloudwatch.TreatMissingData.IGNORE,
        }),
    );
    for (const alarm of [...alarms, ...mailAlarms]) {
      alarm.addAlarmAction(notify);
      alarm.addOkAction(notify);
    }
    for (const alarm of mailAlarms) {
      alarm.addAlarmAction(new LambdaAction(mailPause, { useUniquePermissionId: true }));
    }
  }
}
