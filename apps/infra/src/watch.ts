import { CfnOutput, Duration, LegacyStackSynthesizer, Stack, type StackProps } from "aws-cdk-lib";
import * as cloudtrail from "aws-cdk-lib/aws-cloudtrail";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as sns from "aws-cdk-lib/aws-sns";
import { EmailSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import type { Construct } from "constructs";

export type WatchStackProps = StackProps & { orgId: string; alertEmail: string };

export const trailName = "fidant-watch";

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

    new CfnOutput(this, "LogGroupName", { value: trail.logGroup?.logGroupName ?? "" });
    new CfnOutput(this, "TopicArn", { value: topic.topicArn });
  }
}
