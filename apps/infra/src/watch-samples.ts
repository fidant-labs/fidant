import { relayCapRoleName } from "./config.ts";
import { usedServices } from "./watch.ts";

type Event = Record<string, unknown>;

// Fields per https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-event-reference-record-contents.html; names are the API's own.
const event = (eventSource: string, eventName: string, more: Event = {}): Event => ({
  eventVersion: "1.11",
  eventSource,
  eventName,
  awsRegion: "eu-north-1",
  readOnly: false,
  ...more,
});

const stack = (eventName: string, requestParameters?: Event) =>
  event("cloudformation.amazonaws.com", eventName, requestParameters ? { requestParameters } : {});
const iam = (eventName: string, requestParameters: Event = {}) =>
  event("iam.amazonaws.com", eventName, { awsRegion: "us-east-1", requestParameters });
const calls = (eventSource: string, names: string[]) =>
  names.map((name) => event(eventSource, name));
const session = (roleName: string) => ({
  userIdentity: {
    type: "AssumedRole",
    sessionContext: { sessionIssuer: { type: "Role", userName: roleName } },
  },
});

export function samples(members: string[]): Record<string, { match: Event[]; miss: Event[] }> {
  const [dns = "", poc = ""] = members;
  const write = (eventSource: string, account: string, more: Event = {}) =>
    event(`${eventSource}.amazonaws.com`, "CreateThing", { recipientAccountId: account, ...more });
  return {
    // stackName per https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/cfn-api-logging-cloudtrail.html; changeSetType inferred, checked by runbook step 8; null parameters inferred from the sign-in example on https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html.
    "Fidant AWS new stack": {
      match: [
        stack("CreateStack", { stackName: "FidantNew" }),
        stack("CreateStackSet", { stackSetName: "fidant-new" }),
        stack("CreateStackInstances", { stackSetName: "fidant-new" }),
        stack("ImportStacksToStackSet", { stackSetName: "fidant-new" }),
        stack("CreateChangeSet", { stackName: "FidantNew", changeSetType: "CREATE" }),
        stack("CreateChangeSet", { stackName: "FidantApp", changeSetType: "IMPORT" }),
        stack("CreateChangeSet"),
        event("cloudformation.amazonaws.com", "CreateChangeSet", { requestParameters: null }),
      ],
      miss: [
        stack("CreateChangeSet", { stackName: "FidantApp", changeSetType: "UPDATE" }),
        stack("CreateChangeSet", { stackName: "FidantApp" }),
        stack("ExecuteChangeSet", { stackName: "FidantApp" }),
        stack("UpdateStack", { stackName: "FidantApp" }),
        event("opsworks.amazonaws.com", "CreateStack"),
      ],
    },
    // Lambda's dated names as https://docs.aws.amazon.com/lambda/latest/dg/logging-using-cloudtrail.html shows CreateFunction20150331; the other suffixes are inferred, and runbook step 8 checks the logged names; the rest are API operation names.
    "Fidant AWS code or box created": {
      match: [
        ...calls("lambda.amazonaws.com", [
          "CreateFunction20150331",
          "CreateFunctionUrlConfig",
          "UpdateFunctionCode20150331v2",
          "UpdateFunctionConfiguration20150331v2",
          "AddPermission20150331v2",
          "CreateEventSourceMapping20150331",
        ]),
        ...calls("cloudfront.amazonaws.com", ["CreateFunction", "UpdateFunction"]),
        ...calls("events.amazonaws.com", ["PutRule", "PutTargets"]),
        ...calls("scheduler.amazonaws.com", ["CreateSchedule", "UpdateSchedule"]),
        ...calls("ec2.amazonaws.com", [
          "RunInstances",
          "CreateFleet",
          "RequestSpotInstances",
          "RequestSpotFleet",
          "CreateLaunchTemplate",
          "CreateLaunchTemplateVersion",
        ]),
        event("autoscaling.amazonaws.com", "CreateAutoScalingGroup"),
        ...calls("lightsail.amazonaws.com", [
          "CreateInstances",
          "CreateInstancesFromSnapshot",
          "CreateContainerService",
          "CreateContainerServiceDeployment",
        ]),
        ...calls("ecs.amazonaws.com", [
          "CreateCluster",
          "CreateService",
          "RegisterTaskDefinition",
          "RunTask",
          "StartTask",
        ]),
      ],
      miss: [
        event("lambda.amazonaws.com", "GetFunction20150331v2", { readOnly: true }),
        event("lambda.amazonaws.com", "DeleteFunction20150331"),
        event("ecs.amazonaws.com", "UpdateService"),
        event("ec2.amazonaws.com", "DeleteLaunchTemplate"),
        event("lightsail.amazonaws.com", "GetInstanceMetricData", { readOnly: true }),
      ],
    },
    // API operation names of API Gateway, Systems Manager and CloudFormation; event sources inferred.
    "Fidant AWS API, automation or hook created": {
      match: [
        ...calls("apigateway.amazonaws.com", [
          "CreateRestApi",
          "ImportRestApi",
          "PutRestApi",
          "PutIntegration",
          "UpdateIntegration",
          "CreateApi",
          "ImportApi",
          "CreateIntegration",
          "CreateIntegrationResponse",
          "UpdateIntegrationResponse",
        ]),
        ...calls("ssm.amazonaws.com", [
          "CreateAssociation",
          "CreateAssociationBatch",
          "UpdateAssociation",
          "CreateDocument",
          "UpdateDocument",
          "UpdateDocumentDefaultVersion",
          "RegisterTaskWithMaintenanceWindow",
          "StartAutomationExecution",
        ]),
        ...calls("cloudformation.amazonaws.com", [
          "RegisterType",
          "ActivateType",
          "SetTypeConfiguration",
          "SetTypeDefaultVersion",
        ]),
      ],
      miss: [
        event("apigateway.amazonaws.com", "GetRestApis", { readOnly: true }),
        event("apigateway.amazonaws.com", "DeleteIntegration"),
        event("ssm.amazonaws.com", "PutParameter"),
        event("cloudformation.amazonaws.com", "DeregisterType"),
      ],
    },
    // Lightsail logs every action (https://docs.aws.amazon.com/lightsail/latest/userguide/logging-lightsail-api-calls-using-aws-cloudtrail.html); the rest are API operation names.
    "Fidant AWS box access opened": {
      match: [
        ...calls("lightsail.amazonaws.com", [
          "GetInstanceAccessDetails",
          "DownloadDefaultKeyPair",
          "CreateKeyPair",
          "ImportKeyPair",
          "CreateInstanceSnapshot",
          "CreateDiskSnapshot",
          "ExportSnapshot",
          "EnableAddOn",
        ]),
        ...calls("ec2-instance-connect.amazonaws.com", [
          "SendSSHPublicKey",
          "SendSerialConsoleSSHPublicKey",
        ]),
        ...calls("ssm.amazonaws.com", ["CreateActivation", "StartSession", "SendCommand"]),
        event("ecs.amazonaws.com", "ExecuteCommand"),
      ],
      miss: [
        event("lightsail.amazonaws.com", "GetInstance", { readOnly: true }),
        event("lightsail.amazonaws.com", "PutInstancePublicPorts"),
        event("ssm.amazonaws.com", "PutParameter"),
      ],
    },
    // sessionIssuer.userName per https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html, checked on the relay cap's own calls by runbook step 8.
    "Fidant AWS box ports changed": {
      match: [
        ...calls("lightsail.amazonaws.com", [
          "PutInstancePublicPorts",
          "OpenInstancePublicPorts",
          "CloseInstancePublicPorts",
        ]),
        event(
          "lightsail.amazonaws.com",
          "PutInstancePublicPorts",
          session("AWSReservedSSO_Admin_0123456789abcdef"),
        ),
        event("lightsail.amazonaws.com", "OpenInstancePublicPorts", {
          userIdentity: { type: "Root" },
        }),
      ],
      miss: [
        event("lightsail.amazonaws.com", "PutInstancePublicPorts", session(relayCapRoleName)),
        event("lightsail.amazonaws.com", "CloseInstancePublicPorts", session(relayCapRoleName)),
        event("lightsail.amazonaws.com", "GetInstancePortStates", { readOnly: true }),
      ],
    },
    // API operation names of S3, SNS, SQS, CloudWatch Logs, EventBridge, Observability Access Manager, SES (v1 and v2), ECR and Secrets Manager.
    "Fidant AWS data shared out": {
      match: [
        ...calls("s3.amazonaws.com", [
          "PutBucketPolicy",
          "PutBucketReplication",
          "PutBucketInventoryConfiguration",
          "PutBucketNotification",
          "PutBucketNotificationConfiguration",
          "PutBucketLogging",
        ]),
        ...calls("sns.amazonaws.com", ["Subscribe", "SetTopicAttributes"]),
        event("sqs.amazonaws.com", "SetQueueAttributes"),
        ...calls("logs.amazonaws.com", [
          "PutSubscriptionFilter",
          "PutAccountPolicy",
          "CreateDelivery",
          "PutDestination",
          "PutDestinationPolicy",
          "CreateExportTask",
          "PutResourcePolicy",
        ]),
        ...calls("events.amazonaws.com", ["CreateApiDestination", "PutPermission"]),
        ...calls("oam.amazonaws.com", ["CreateLink", "UpdateLink"]),
        ...calls("ses.amazonaws.com", [
          "CreateReceiptRule",
          "UpdateReceiptRule",
          "PutIdentityPolicy",
          "CreateEmailIdentityPolicy",
          "UpdateEmailIdentityPolicy",
        ]),
        ...calls("ecr.amazonaws.com", ["SetRepositoryPolicy", "PutReplicationConfiguration"]),
        event("secretsmanager.amazonaws.com", "PutResourcePolicy"),
      ],
      miss: [
        event("s3.amazonaws.com", "GetBucketPolicy", { readOnly: true }),
        event("s3.amazonaws.com", "PutBucketTagging"),
        event("sns.amazonaws.com", "Unsubscribe"),
        event("logs.amazonaws.com", "PutRetentionPolicy"),
        event("oam.amazonaws.com", "DeleteLink"),
      ],
    },
    // IAM logs every action in us-east-1 (https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html); permissionsBoundary inferred, checked by runbook step 8.
    "Fidant AWS identity changed": {
      match: [
        ...[
          "CreateUser",
          "CreateLoginProfile",
          "UpdateLoginProfile",
          "CreateAccessKey",
          "UpdateAccessKey",
          "CreateServiceSpecificCredential",
          "ResetServiceSpecificCredential",
          "UpdateServiceSpecificCredential",
          "UploadSSHPublicKey",
          "UpdateSSHPublicKey",
          "UploadSigningCertificate",
          "UpdateSigningCertificate",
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
        ].map((name) => iam(name)),
        iam("CreateRole", { roleName: "fidant-new" }),
      ],
      miss: [
        iam("CreateRole", {
          roleName: "fidant-new",
          permissionsBoundary: "arn:aws:iam::222222222222:policy/fidant-deploy-boundary",
        }),
        iam("AttachRolePolicy", { roleName: "fidant-new" }),
        iam("GetRole", { roleName: "fidant-new" }),
        iam("DeleteSSHPublicKey"),
        event("mq.amazonaws.com", "CreateUser"),
      ],
    },
    // API operation names of CloudTrail and Organizations.
    "Fidant AWS trail changed": {
      match: [
        ...calls("cloudtrail.amazonaws.com", [
          "CreateTrail",
          "StopLogging",
          "DeleteTrail",
          "UpdateTrail",
          "PutEventSelectors",
          "RegisterOrganizationDelegatedAdmin",
          "DeregisterOrganizationDelegatedAdmin",
        ]),
        ...calls("organizations.amazonaws.com", [
          "DisableAWSServiceAccess",
          "RegisterDelegatedAdministrator",
          "DeregisterDelegatedAdministrator",
          "RemoveAccountFromOrganization",
          "LeaveOrganization",
        ]),
      ],
      miss: [
        event("cloudtrail.amazonaws.com", "GetTrailStatus", { readOnly: true }),
        event("cloudtrail.amazonaws.com", "LookupEvents", { readOnly: true }),
        event("organizations.amazonaws.com", "DescribeOrganization", { readOnly: true }),
        event("organizations.amazonaws.com", "ListDelegatedAdministrators", { readOnly: true }),
      ],
    },
    // readOnly is present only where it applies, per the record contents page above.
    "Fidant AWS write outside eu-north-1 and us-east-1": {
      match: [
        event("lambda.amazonaws.com", "CreateFunction20150331", { awsRegion: "eu-west-1" }),
        event("s3.amazonaws.com", "CreateBucket", { awsRegion: "us-west-2" }),
      ],
      miss: [
        event("lambda.amazonaws.com", "CreateFunction20150331"),
        event("iam.amazonaws.com", "CreateRole", { awsRegion: "us-east-1" }),
        event("ec2.amazonaws.com", "DescribeRegions", { awsRegion: "eu-west-1", readOnly: true }),
        { eventVersion: "1.11", eventSource: "example.amazonaws.com", awsRegion: "eu-west-1" },
      ],
    },
    // recipientAccountId and readOnly per the IAM page above; runbook step 6 sends a failed write to an unused service and reads it back.
    "Fidant AWS write to an unused service": {
      match: [
        write("apigateway", poc),
        write("codebuild", dns),
        write("states", poc, { errorCode: "AccessDenied" }),
        write("ec2-instance-connect", poc),
        write("ecr-public", poc),
        write("ssmmessages", poc),
        write("sts", poc, { eventName: "GetSessionToken" }),
        write("cloudtrail", dns, { eventName: "UpdateTrail" }),
      ],
      miss: [
        ...usedServices.map((service) => write(service, poc)),
        write("apigateway", poc, { readOnly: true }),
        write("apigateway", "444444444444"),
        write("sts", poc, { eventName: "AssumeRole", readOnly: true }),
        {
          eventVersion: "1.05",
          eventSource: "signin.amazonaws.com",
          eventName: "ConsoleLogin",
          awsRegion: "us-east-1",
          recipientAccountId: poc,
        },
      ],
    },
    "Fidant AWS trail silent": {
      match: [event("ssm.amazonaws.com", "GetParameter", { readOnly: true })],
      miss: [{ eventName: "GetParameter" }],
    },
  };
}
