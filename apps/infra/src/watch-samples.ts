import { bootstrapStacks } from "./ci.ts";
import { relayCapRoleName, releaseRoleName } from "./config.ts";
import { ownStacks, usedServices } from "./watch.ts";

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

const ecsRole = "aws-service-role/ecs.amazonaws.com/AWSServiceRoleForECS";
const balancerRole =
  "aws-service-role/elasticloadbalancing.amazonaws.com/AWSServiceRoleForElasticLoadBalancing";

export function samples(members: string[]): Record<string, { match: Event[]; miss: Event[] }> {
  const [dns = "", poc = ""] = members;
  const session = (role: string, account = poc) => ({
    userIdentity: {
      type: "AssumedRole",
      sessionContext: {
        sessionIssuer: {
          type: "Role",
          arn: `arn:aws:iam::${account}:role/${role}`,
          userName: role.split("/").at(-1),
        },
      },
    },
  });
  const calledBy = (role: string, eventSource: string, eventName: string, account = poc) =>
    event(eventSource, eventName, session(role, account));
  const routineRoles = [releaseRoleName, relayCapRoleName, ecsRole, balancerRole];
  const byRoutineRoles = (eventSource: string, eventName: string) =>
    routineRoles.map((role) => calledBy(role, eventSource, eventName));
  const byLookalikes = (eventSource: string, eventName: string) => [
    ...[dns, "444444444444"].flatMap((account) =>
      routineRoles.map((role) => calledBy(role, eventSource, eventName, account)),
    ),
    ...["x/fidant-release", "x/relay-cap", "AWSServiceRoleForECS"].map((role) =>
      calledBy(role, eventSource, eventName),
    ),
    event(eventSource, eventName, {
      userIdentity: {
        type: "FederatedUser",
        sessionContext: {
          sessionIssuer: {
            type: "IAMUser",
            arn: `arn:aws:iam::${poc}:user/${releaseRoleName}`,
            userName: releaseRoleName,
          },
        },
      },
    }),
  ];
  const updateService = (requestParameters: Event = {}) =>
    event("ecs.amazonaws.com", "UpdateService", {
      ...session(releaseRoleName),
      requestParameters: { cluster: "fidant", service: "fidant-signal", ...requestParameters },
    });
  const write = (eventSource: string, account: string, more: Event = {}) =>
    event(`${eventSource}.amazonaws.com`, "CreateThing", { recipientAccountId: account, ...more });
  const other = "999999999999";
  const changeSet = (
    account: string,
    stackName: string,
    awsRegion = "eu-north-1",
    eventSource = "cloudformation.amazonaws.com",
  ) =>
    event(eventSource, "CreateChangeSet", {
      recipientAccountId: account,
      awsRegion,
      requestParameters: { stackName, changeSetName: "cdk-deploy-change-set" },
    });
  const own = (account: string, stacks: Record<string, string[]>, more: string[] = []) => [
    ...Object.entries(stacks).flatMap(([region, names]) =>
      names.map((name) => changeSet(account, name, region)),
    ),
    ...more.flatMap((name) => [changeSet(account, name), changeSet(account, name, "us-east-1")]),
  ];
  const inAccount = (
    account: string,
    stacks: Record<string, string[]>,
    otherMember: string,
    usEast1Stack: string,
    otherMemberStack: string,
    euStack: string,
  ) => ({
    match: [
      changeSet(account, "FidantNew"),
      changeSet(account, "FidantNew", "us-east-1"),
      changeSet(account, usEast1Stack),
      changeSet(account, usEast1Stack, "eu-west-1"),
      changeSet(account, "FidantWatch"),
      changeSet(account, "CDKToolkitX"),
      changeSet(account, otherMemberStack),
      changeSet(account, euStack, "us-east-1"),
    ],
    miss: [
      ...own(account, stacks, bootstrapStacks),
      changeSet(otherMember, "FidantNew"),
      changeSet(other, "FidantNew"),
      stack("CreateChangeSet", { stackName: "FidantNew" }),
      event("cloudformation.amazonaws.com", "CreateChangeSet", {
        recipientAccountId: account,
        requestParameters: null,
      }),
      changeSet(account, "FidantNew", "eu-north-1", "servicecatalog.amazonaws.com"),
      { ...changeSet(account, "FidantNew"), eventName: "ExecuteChangeSet" },
    ],
  });
  return {
    // stackName per https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/cfn-api-logging-cloudtrail.html and as logged on 2026-12-10, with no changeSetType; null parameters inferred from the sign-in example on https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html.
    "Fidant AWS new stack": {
      match: [
        stack("CreateStack", { stackName: "FidantNew" }),
        stack("CreateStackSet", { stackSetName: "fidant-new" }),
        stack("CreateStackInstances", { stackSetName: "fidant-new" }),
        stack("ImportStacksToStackSet", { stackSetName: "fidant-new" }),
        stack("DeleteStack", { stackName: "FidantApp" }),
        changeSet(other, "FidantNew"),
        changeSet(other, "FidantDns"),
        changeSet(other, "CDKToolkit"),
        changeSet(other, "FidantWatch", "us-east-1"),
        stack("CreateChangeSet", { stackName: "FidantNew" }),
        stack("CreateChangeSet"),
        event("cloudformation.amazonaws.com", "CreateChangeSet", { requestParameters: null }),
        event("cloudformation.amazonaws.com", "CreateChangeSet", {
          recipientAccountId: poc,
          requestParameters: null,
        }),
        event("cloudformation.amazonaws.com", "CreateChangeSet", {
          recipientAccountId: dns,
          requestParameters: { changeSetName: "cdk-deploy-change-set" },
        }),
      ],
      miss: [
        ...own(other, ownStacks.mgmt),
        stack("CreateChangeSet", { stackName: "FidantWatch" }),
        changeSet(dns, "FidantNew"),
        changeSet(poc, "FidantNew"),
        stack("ExecuteChangeSet", { stackName: "FidantNew" }),
        stack("UpdateStack", { stackName: "FidantApp" }),
        event("opsworks.amazonaws.com", "CreateStack"),
        event("opsworks.amazonaws.com", "DeleteStack"),
        changeSet(other, "FidantNew", "eu-north-1", "servicecatalog.amazonaws.com"),
      ],
    },
    "Fidant AWS new stack in fidant-dns": inAccount(
      dns,
      ownStacks.dns,
      poc,
      "FidantDnssec",
      "FidantApp",
      "FidantDns",
    ),
    "Fidant AWS new stack in fidant-poc": inAccount(
      poc,
      ownStacks.poc,
      dns,
      "FidantPages",
      "FidantDns",
      "FidantSignal",
    ),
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
        ...[
          { desiredCount: 0 },
          { taskDefinition: "fidant-signal:1" },
          { networkConfiguration: { awsvpcConfiguration: { subnets: ["subnet-0"] } } },
          { loadBalancers: [{ targetGroupArn: "arn:aws:elasticloadbalancing:x" }] },
        ].map((change) => updateService({ ...change, forceNewDeployment: true })),
      ],
      miss: [
        event("lambda.amazonaws.com", "GetFunction20150331v2", { readOnly: true }),
        event("lambda.amazonaws.com", "DeleteFunction20150331"),
        updateService({ forceNewDeployment: true }),
        event("ec2.amazonaws.com", "DeleteLaunchTemplate"),
        event("lightsail.amazonaws.com", "GetInstanceMetricData", { readOnly: true }),
        event("lightsail.amazonaws.com", "GetInstances", { readOnly: true }),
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
          "CreateInstancesFromSnapshot",
          "CreateDiskFromSnapshot",
          "CopySnapshot",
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
    // sessionIssuer.userName per https://docs.aws.amazon.com/IAM/latest/UserGuide/cloudtrail-integration.html, checked on the relay cap's own calls by runbook step 8; roleName inferred, checked by step 8 too.
    "Fidant AWS box ports or relay cap role changed": {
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
        ...[
          "CreateRole",
          "DeleteRole",
          "UpdateRole",
          "UpdateRoleDescription",
          "UpdateAssumeRolePolicy",
          "PutRolePolicy",
          "DeleteRolePolicy",
          "AttachRolePolicy",
          "DetachRolePolicy",
          "PutRolePermissionsBoundary",
          "DeleteRolePermissionsBoundary",
          "TagRole",
          "UntagRole",
          "AddRoleToInstanceProfile",
        ].map((name) => iam(name, { roleName: relayCapRoleName })),
      ],
      miss: [
        event("lightsail.amazonaws.com", "PutInstancePublicPorts", session(relayCapRoleName)),
        event("lightsail.amazonaws.com", "CloseInstancePublicPorts", session(relayCapRoleName)),
        event("lightsail.amazonaws.com", "GetInstancePortStates", { readOnly: true }),
        iam("GetRole", { roleName: relayCapRoleName }),
        iam("GetRolePolicy", { roleName: relayCapRoleName }),
        iam("ListRolePolicies", { roleName: relayCapRoleName }),
        iam("ListAttachedRolePolicies", { roleName: relayCapRoleName }),
        iam("PutRolePolicy", { roleName: "fidant-new" }),
        event("lambda.amazonaws.com", "UpdateFunctionConfiguration20150331v2", {
          requestParameters: { roleName: relayCapRoleName },
        }),
      ],
    },
    // API operation names of S3, SNS, SQS, CloudWatch Logs, EventBridge, SES (v1 and v2), ECR and Secrets Manager.
    "Fidant AWS data shared out": {
      match: [
        ...calls("s3.amazonaws.com", [
          "PutBucketPolicy",
          "PutBucketReplication",
          "PutBucketInventoryConfiguration",
          "PutBucketNotification",
          "PutBucketNotificationConfiguration",
        ]),
        ...calls("sns.amazonaws.com", ["Subscribe", "SetTopicAttributes"]),
        event("sqs.amazonaws.com", "SetQueueAttributes"),
        event("logs.amazonaws.com", "PutResourcePolicy"),
        ...calls("events.amazonaws.com", ["CreateApiDestination", "PutPermission"]),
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
      ],
    },
    // API operation names of S3, CloudWatch Logs, Observability Access Manager, Elastic Load Balancing, EC2 and WAF. A load balancer's access logs and a flow log may go to another account's bucket (https://docs.aws.amazon.com/elasticloadbalancing/latest/application/enable-access-logging.html, https://docs.aws.amazon.com/vpc/latest/userguide/flow-logs-s3-permissions.html), and so may a vended log delivery (https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/AWS-vended-logs-permissions-V2.html), a scheduled query's results (https://docs.aws.amazon.com/AmazonCloudWatchLogs/latest/APIReference/API_S3Configuration.html) and a web ACL's logs (https://docs.aws.amazon.com/waf/latest/developerguide/logging-s3.html).
    "Fidant AWS logs shared out": {
      match: [
        event("s3.amazonaws.com", "PutBucketLogging"),
        ...calls("logs.amazonaws.com", [
          "PutSubscriptionFilter",
          "PutAccountPolicy",
          "CreateDelivery",
          "PutDeliverySource",
          "PutDeliveryDestination",
          "PutDeliveryDestinationPolicy",
          "PutDestination",
          "PutDestinationPolicy",
          "CreateExportTask",
          "CreateScheduledQuery",
          "UpdateScheduledQuery",
        ]),
        ...calls("oam.amazonaws.com", ["CreateLink", "UpdateLink"]),
        event("elasticloadbalancing.amazonaws.com", "ModifyLoadBalancerAttributes"),
        event("ec2.amazonaws.com", "CreateFlowLogs"),
        event("wafv2.amazonaws.com", "PutLoggingConfiguration", { awsRegion: "us-east-1" }),
      ],
      miss: [
        event("s3.amazonaws.com", "GetBucketLogging", { readOnly: true }),
        event("logs.amazonaws.com", "GetDeliverySource", { readOnly: true }),
        event("logs.amazonaws.com", "PutRetentionPolicy"),
        event("logs.amazonaws.com", "DeleteScheduledQuery"),
        event("wafv2.amazonaws.com", "DeleteLoggingConfiguration", { awsRegion: "us-east-1" }),
        event("oam.amazonaws.com", "DeleteLink"),
        event("elasticloadbalancing.amazonaws.com", "ModifyTargetGroupAttributes"),
        event("ec2.amazonaws.com", "DeleteFlowLogs"),
      ],
    },
    // Route 53 logs every action in us-east-1 (https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/logging-using-cloudtrail.html), and CloudFront its calls there too, with UpdateDistribution undated (https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/logging_using_cloudtrail.html); WAF logs as wafv2.amazonaws.com, a CloudFront web ACL's calls in us-east-1 (https://docs.aws.amazon.com/waf/latest/developerguide/understanding-waf-entries.html); ACM as acm.amazonaws.com (https://docs.aws.amazon.com/acm/latest/userguide/acm-supported-actions-in-cloudtrail.html); the rest are API operation names.
    "Fidant AWS site or name changed": {
      match: [
        ...[
          "ChangeResourceRecordSets",
          "CreateTrafficPolicyInstance",
          "UpdateTrafficPolicyInstance",
          "DisableHostedZoneDNSSEC",
          "DeactivateKeySigningKey",
          "DeleteKeySigningKey",
        ].map((name) => event("route53.amazonaws.com", name, { awsRegion: "us-east-1" })),
        ...[
          "CreateDistribution",
          "CreateDistributionWithTags",
          "CreateDistributionTenant",
          "CopyDistribution",
          "UpdateDistribution",
          "UpdateDistributionTenant",
          "UpdateDistributionWithStagingConfig",
          "UpdateDomainAssociation",
          "AssociateAlias",
          "AssociateDistributionWebACL",
          "AssociateDistributionTenantWebACL",
        ].map((name) => event("cloudfront.amazonaws.com", name, { awsRegion: "us-east-1" })),
        ...["UpdateWebACL", "UpdateRuleGroup"].map((name) =>
          event("wafv2.amazonaws.com", name, { awsRegion: "us-east-1" }),
        ),
        event("wafv2.amazonaws.com", "AssociateWebACL"),
        ...["us-east-1", "eu-north-1", "eu-west-1"].map((awsRegion) =>
          event("acm.amazonaws.com", "RequestCertificate", { awsRegion }),
        ),
        ...calls("acm.amazonaws.com", [
          "ExportCertificate",
          "CreateAcmeEndpoint",
          "CreateAcmeExternalAccountBinding",
          "CreateAcmeDomainValidation",
        ]),
        ...calls("elasticloadbalancing.amazonaws.com", [
          "ModifyListener",
          "CreateRule",
          "ModifyRule",
        ]),
        ...calls("ec2.amazonaws.com", [
          "CreateVpcPeeringConnection",
          "AcceptVpcPeeringConnection",
          "CreateRoute",
        ]),
      ],
      miss: [
        event("wafv2.amazonaws.com", "GetWebACL", { awsRegion: "us-east-1", readOnly: true }),
        event("wafv2.amazonaws.com", "CreateWebACL", { awsRegion: "us-east-1" }),
        event("acm.amazonaws.com", "DescribeCertificate", { readOnly: true }),
        event("acm.amazonaws.com", "DeleteCertificate"),
        event("elasticloadbalancing.amazonaws.com", "RegisterTargets"),
        event("ec2.amazonaws.com", "CreateRouteTable"),
        event("cloudfront.amazonaws.com", "CreateInvalidation", { awsRegion: "us-east-1" }),
        event("cloudfront.amazonaws.com", "GetDistribution", {
          awsRegion: "us-east-1",
          readOnly: true,
        }),
        event("route53.amazonaws.com", "ListResourceRecordSets", {
          awsRegion: "us-east-1",
          readOnly: true,
        }),
        event("route53.amazonaws.com", "GetTrafficPolicyInstance", {
          awsRegion: "us-east-1",
          readOnly: true,
        }),
        event("route53.amazonaws.com", "EnableHostedZoneDNSSEC", { awsRegion: "us-east-1" }),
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
    // Sources and names per https://docs.aws.amazon.com/singlesignon/latest/userguide/sso-info-in-cloudtrail.html, https://docs.aws.amazon.com/singlesignon/latest/userguide/scim-logging-using-cloudtrail.html, https://docs.aws.amazon.com/singlesignon/latest/userguide/understanding-sign-in-events.html and https://aws.amazon.com/blogs/security/modifications-to-aws-cloudtrail-event-data-of-iam-identity-center/; the console's names are IAM actions of sso and sso-directory; the sources of identity-sync and account-access are inferred (0193).
    "Fidant AWS Identity Center changed": {
      match: [
        ...calls("identitystore.amazonaws.com", [
          "CreateUser",
          "CreateGroupMembership",
          "UpdateUser",
          "DeleteGroupMembership",
        ]),
        ...calls("sso-directory.amazonaws.com", [
          "CreateUser",
          "AddMemberToGroup",
          "EnableUser",
          "UpdatePassword",
          "DeleteMfaDeviceForUser",
          "CompleteWebAuthnDeviceRegistration",
          "EnableExternalIdPConfigurationForDirectory",
          "DisableExternalIdPConfigurationForDirectory",
          "ImportExternalIdPCertificate",
          "CreateBearerToken",
          "RemoveMemberFromGroup",
        ]),
        ...calls("identitystore-scim.amazonaws.com", ["CreateUser", "PatchGroup"]),
        ...calls("sso.amazonaws.com", [
          "CreateAccountAssignment",
          "CreatePermissionSet",
          "UpdatePermissionSet",
          "PutInlinePolicyToPermissionSet",
          "PutPermissionsPolicy",
          "AttachManagedPolicyToPermissionSet",
          "DetachManagedPolicyFromPermissionSet",
          "DeletePermissionsBoundaryFromPermissionSet",
          "ProvisionPermissionSet",
          "AssociateProfile",
          "AssociateDirectory",
          "DisassociateDirectory",
          "PutMfaDeviceManagementForDirectory",
          "StartSSO",
        ]),
        ...calls("account-access.amazonaws.com", ["CreateApplication", "CreateEntitlement"]),
        event("identity-sync.amazonaws.com", "CreateSyncFilter"),
      ],
      miss: [
        ...calls("sso.amazonaws.com", [
          "Authenticate",
          "Federate",
          "Logout",
          "CreateToken",
          "RegisterClient",
          "StartDeviceAuthorization",
        ]),
        ...["GetRoleCredentials", "ListAccounts"].map((name) =>
          event("sso.amazonaws.com", name, { readOnly: true }),
        ),
        event("sso-oauth.amazonaws.com", "CreateTokenWithIAM"),
        ...calls("signin.amazonaws.com", ["CredentialVerification", "UserAuthentication"]),
        ...["DescribeUsers", "SearchGroups"].map((name) =>
          event("sso-directory.amazonaws.com", name, { readOnly: true }),
        ),
        iam("CreateUser"),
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
    // recipientAccountId and readOnly per the IAM page above; runbook step 9 sends a failed write to an unused service and reads it back; the event without eventSource checks, through step 7, that `!=` misses an absent field.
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
          eventName: "CreateThing",
          awsRegion: "eu-north-1",
          readOnly: false,
          recipientAccountId: poc,
        },
        {
          eventVersion: "1.05",
          eventSource: "signin.amazonaws.com",
          eventName: "ConsoleLogin",
          awsRegion: "us-east-1",
          recipientAccountId: poc,
        },
      ],
    },
    // The service watches count a write by its source and `readOnly`, so a match needs no name here. The form of a role's and a service-linked role's sessionIssuer.arn is on https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-event-reference-user-identity.html and https://docs.aws.amazon.com/eks/latest/userguide/understanding-service-name-entries.html (0195).
    "Fidant AWS write to a site service": {
      match: [
        event("acm.amazonaws.com", "ImportCertificate"),
        ...["PublishFunction", "UpdateResponseHeadersPolicy", "DisassociateDistributionWebACL"].map(
          (name) => event("cloudfront.amazonaws.com", name, { awsRegion: "us-east-1" }),
        ),
        event("cloudfront.amazonaws.com", "CreateInvalidation", { awsRegion: "us-east-1" }),
        ...calls("elasticloadbalancing.amazonaws.com", [
          "AddListenerCertificates",
          "CreateListener",
          "SetSecurityGroups",
          "RegisterTargets",
        ]),
        calledBy("fidant-new", "elasticloadbalancing.amazonaws.com", "RegisterTargets"),
        event("pricingplanmanager.amazonaws.com", "CancelSubscription"),
        ...["ActivateKeySigningKey", "CreateHostedZone", "NewCall"].map((name) =>
          event("route53.amazonaws.com", name, { awsRegion: "us-east-1" }),
        ),
        event("wafv2.amazonaws.com", "DisassociateWebACL", { errorCode: "AccessDenied" }),
        ...byLookalikes("cloudfront.amazonaws.com", "CreateInvalidation"),
      ],
      miss: [
        ...byRoutineRoles("elasticloadbalancing.amazonaws.com", "RegisterTargets"),
        calledBy(releaseRoleName, "cloudfront.amazonaws.com", "CreateInvalidation"),
        calledBy(ecsRole, "elasticloadbalancing.amazonaws.com", "DeregisterTargets"),
        event("acm.amazonaws.com", "DescribeCertificate", { readOnly: true }),
        event("s3.amazonaws.com", "CreateBucket"),
        event("route53domains.amazonaws.com", "TransferDomain"),
        { eventSource: "route53.amazonaws.com", eventName: "CreateHostedZone" },
      ],
    },
    "Fidant AWS write to a compute service": {
      match: [
        ...calls("cloudformation.amazonaws.com", ["UpdateStack", "SetStackPolicy"]),
        ...calls("ec2.amazonaws.com", [
          "AttachNetworkInterface",
          "AuthorizeSecurityGroupIngress",
          "CreateNetworkInterface",
          "CreateNetworkInterfacePermission",
          "CreateVpcEndpoint",
          "ModifySnapshotAttribute",
        ]),
        ...calls("ecs.amazonaws.com", ["RunTask", "UpdateService"]),
        calledBy("fidant-new", "ecs.amazonaws.com", "UpdateService"),
        ...calls("lambda.amazonaws.com", [
          "PublishLayerVersion20181031",
          "PutFunctionEventInvokeConfig",
        ]),
        ...calls("lightsail.amazonaws.com", ["CreateBucketAccessKey", "SetupInstanceHttps"]),
        ...calls("ssm.amazonaws.com", ["ModifyDocumentPermission", "PutParameter"]),
        event("ssm.amazonaws.com", "PutParameter", { userIdentity: { type: "Root" } }),
        ...byLookalikes("ssm.amazonaws.com", "PutParameter"),
      ],
      miss: [
        ...byRoutineRoles("ec2.amazonaws.com", "CreateNetworkInterface"),
        ...["CreateChangeSet", "ExecuteChangeSet", "DeleteChangeSet"].map((name) =>
          stack(name, { stackName: "FidantApp" }),
        ),
        calledBy(releaseRoleName, "ecs.amazonaws.com", "UpdateService"),
        calledBy(relayCapRoleName, "ssm.amazonaws.com", "PutParameter"),
        calledBy(relayCapRoleName, "lightsail.amazonaws.com", "PutInstancePublicPorts"),
        calledBy(ecsRole, "ec2.amazonaws.com", "CreateNetworkInterfacePermission"),
        event("ecs.amazonaws.com", "TaskCreated", {
          userIdentity: { invokedBy: "ecs.amazonaws.com" },
        }),
        event("ec2.amazonaws.com", "NetworkInterfaceAttachmentCompleted", {
          userIdentity: { invokedBy: "ec2.amazonaws.com" },
        }),
        event("ec2.amazonaws.com", "DescribeInstances", { readOnly: true }),
        event("ec2-instance-connect.amazonaws.com", "SendSSHPublicKey"),
      ],
    },
    // S3 logs some calls under names other than the API's, such as PutBucketPublicAccessBlock (https://docs.aws.amazon.com/AmazonS3/latest/userguide/cloudtrail-logging-s3-info.html).
    "Fidant AWS write to a data service": {
      match: [
        ...calls("ecr.amazonaws.com", ["PutImage", "PutRegistryPolicy"]),
        ...calls("kms.amazonaws.com", ["CreateGrant", "CreateKey", "PutKeyPolicy", "ReplicateKey"]),
        ...calls("s3.amazonaws.com", [
          "DeleteBucketPolicy",
          "PutAccessPointPolicy",
          "PutAccountPublicAccessBlock",
          "PutBucketAcl",
          "PutBucketPublicAccessBlock",
        ]),
        ...calls("secretsmanager.amazonaws.com", ["PutSecretValue", "ReplicateSecretToRegions"]),
        ...byLookalikes("ecr.amazonaws.com", "PutImage"),
      ],
      miss: [
        ...byRoutineRoles("ecr.amazonaws.com", "PutImage"),
        ...["InitiateLayerUpload", "UploadLayerPart", "CompleteLayerUpload"].map((name) =>
          calledBy(releaseRoleName, "ecr.amazonaws.com", name),
        ),
        event("ecr.amazonaws.com", "GetAuthorizationToken"),
        event("ecr.amazonaws.com", "PolicyExecutionEvent", { readOnly: true }),
        event("kms.amazonaws.com", "SynchronizeMultiRegionKey"),
        event("kms.amazonaws.com", "Decrypt", { readOnly: true }),
        event("secretsmanager.amazonaws.com", "GetSecretValue", { readOnly: true }),
        event("s3express.amazonaws.com", "CreateBucket"),
      ],
    },
    "Fidant AWS write to an alarm, log or mail service": {
      match: [
        ...calls("events.amazonaws.com", ["CreateConnection", "DisableRule"]),
        ...calls("logs.amazonaws.com", [
          "DeleteMetricFilter",
          "PutBearerTokenAuthentication",
          "StartQuery",
        ]),
        ...calls("monitoring.amazonaws.com", [
          "DeleteAlarms",
          "DisableAlarmActions",
          "PutAlarmMuteRule",
          "PutMetricStream",
        ]),
        ...calls("ses.amazonaws.com", ["CreateRelay", "SetActiveReceiptRuleSet"]),
        ...calls("sns.amazonaws.com", ["SetSubscriptionAttributes", "Unsubscribe"]),
        ...byRoutineRoles("monitoring.amazonaws.com", "DeleteAlarms"),
      ],
      miss: [
        event("logs.amazonaws.com", "CreateLogStream"),
        calledBy(relayCapRoleName, "logs.amazonaws.com", "CreateLogStream"),
        event("monitoring.amazonaws.com", "DescribeAlarms", { readOnly: true }),
        event("eventsv2.amazonaws.com", "CreateEventBus"),
        event("oam.amazonaws.com", "CreateSink"),
      ],
    },
    "Fidant AWS write to IAM": {
      match: [
        ...[
          "PutRolePolicy",
          "AttachRolePolicy",
          "DeleteRolePolicy",
          "AddRoleToInstanceProfile",
          "CreateServiceLinkedRole",
          "EnableOutboundWebIdentityFederation",
        ].map((name) => iam(name)),
        iam("CreateRole", {
          roleName: releaseRoleName,
          permissionsBoundary: "arn:aws:iam::222222222222:policy/fidant-deploy-boundary",
        }),
        ...byRoutineRoles("iam.amazonaws.com", "PutRolePolicy"),
      ],
      miss: [
        event("iam.amazonaws.com", "GetRole", { readOnly: true }),
        event("sts.amazonaws.com", "GetSessionToken"),
      ],
    },
    "Fidant AWS trail silent": {
      match: [event("ssm.amazonaws.com", "GetParameter", { readOnly: true })],
      miss: [{ eventName: "GetParameter" }],
    },
  };
}
