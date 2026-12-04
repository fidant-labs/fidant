type Event = Record<string, unknown>;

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

export const samples: Record<string, { match: Event[]; miss: Event[] }> = {
  "Fidant AWS new stack": {
    match: [
      stack("CreateStack", { stackName: "FidantNew" }),
      stack("CreateStackSet", { stackSetName: "fidant-new" }),
      stack("CreateStackInstances", { stackSetName: "fidant-new" }),
      stack("ImportStacksToStackSet", { stackSetName: "fidant-new" }),
      stack("CreateChangeSet", { stackName: "FidantNew", changeSetType: "CREATE" }),
      stack("CreateChangeSet", { stackName: "FidantApp", changeSetType: "IMPORT" }),
      stack("CreateChangeSet"),
    ],
    miss: [
      stack("CreateChangeSet", { stackName: "FidantApp", changeSetType: "UPDATE" }),
      stack("ExecuteChangeSet", { stackName: "FidantApp" }),
      stack("UpdateStack", { stackName: "FidantApp" }),
      event("opsworks.amazonaws.com", "CreateStack"),
    ],
  },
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
      event("scheduler.amazonaws.com", "CreateSchedule"),
      event("ec2.amazonaws.com", "RunInstances"),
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
      event("lightsail.amazonaws.com", "GetInstanceMetricData", { readOnly: true }),
    ],
  },
  "Fidant AWS box access opened": {
    match: [
      ...calls("lightsail.amazonaws.com", [
        "GetInstanceAccessDetails",
        "DownloadDefaultKeyPair",
        "CreateKeyPair",
        "ImportKeyPair",
        "OpenInstancePublicPorts",
        "PutInstancePublicPorts",
        "CreateInstanceSnapshot",
        "ExportSnapshot",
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
      event("lightsail.amazonaws.com", "CloseInstancePublicPorts"),
      event("ssm.amazonaws.com", "PutParameter"),
    ],
  },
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
      event("sns.amazonaws.com", "Subscribe"),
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
      ...calls("ses.amazonaws.com", ["CreateReceiptRule", "UpdateReceiptRule"]),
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
  "Fidant AWS identity changed": {
    match: [
      ...[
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
      event("mq.amazonaws.com", "CreateUser"),
    ],
  },
  "Fidant AWS trail changed": {
    match: [
      ...calls("cloudtrail.amazonaws.com", [
        "StopLogging",
        "DeleteTrail",
        "UpdateTrail",
        "PutEventSelectors",
      ]),
      ...calls("organizations.amazonaws.com", [
        "DisableAWSServiceAccess",
        "DeregisterDelegatedAdministrator",
        "RemoveAccountFromOrganization",
        "LeaveOrganization",
      ]),
    ],
    miss: [
      event("cloudtrail.amazonaws.com", "GetTrailStatus", { readOnly: true }),
      event("cloudtrail.amazonaws.com", "LookupEvents", { readOnly: true }),
      event("organizations.amazonaws.com", "DescribeOrganization", { readOnly: true }),
    ],
  },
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
  "Fidant AWS trail silent": {
    match: [event("ssm.amazonaws.com", "GetParameter", { readOnly: true })],
    miss: [{ eventName: "GetParameter" }],
  },
};
