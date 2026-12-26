import { DefaultStackSynthesizer, Duration, Stack, type StackProps } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import type { Construct } from "constructs";
import {
  deployBoundary,
  deploySubject,
  euPagesBucket,
  githubIssuer,
  imageRepository,
  releaseRoleName,
  releaseSessionSeconds,
  releaseSubject,
  releaseWorkflow,
  signalCluster,
  signalService,
  siteDistributionId,
} from "./config.ts";

export const bootstrapStacks = ["CDKToolkit", "CDKToolkitFidantCi"];

export type CiStackProps = StackProps & { release?: boolean };

export class CiStack extends Stack {
  constructor(scope: Construct, id: string, props: CiStackProps) {
    super(scope, id, {
      ...props,
      synthesizer: new DefaultStackSynthesizer({ qualifier: "fidantci" }),
    });

    const github = new iam.OidcProviderNative(this, "GitHub", {
      url: `https://${githubIssuer}`,
      clientIds: ["sts.amazonaws.com"],
    });

    const role = new iam.Role(this, "Deploy", {
      roleName: "fidant-ci-deploy",
      assumedBy: new iam.WebIdentityPrincipal(github.oidcProviderArn, {
        StringEquals: {
          [`${githubIssuer}:aud`]: "sts.amazonaws.com",
          [`${githubIssuer}:sub`]: deploySubject,
        },
      }),
    });

    const iamArn = (path: string) => `arn:aws:iam::${this.account}:${path}`;
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["sts:AssumeRole"],
        resources: ["deploy", "file-publishing"].flatMap((kind) =>
          ["eu-north-1", "us-east-1"].map((region) =>
            iamArn(`role/cdk-hnb659fds-${kind}-role-${this.account}-${region}`),
          ),
        ),
      }),
    );

    if (props.release) {
      const service = `arn:aws:ecs:${this.region}:${this.account}:service/${signalCluster}/${signalService}`;
      const release = new iam.Role(this, "Release", {
        roleName: releaseRoleName,
        maxSessionDuration: Duration.seconds(releaseSessionSeconds),
        assumedBy: new iam.WebIdentityPrincipal(github.oidcProviderArn, {
          StringEquals: {
            [`${githubIssuer}:aud`]: "sts.amazonaws.com",
            [`${githubIssuer}:sub`]: releaseSubject,
            [`${githubIssuer}:job_workflow_ref`]: `${releaseWorkflow}@refs/heads/main`,
          },
        }),
      });
      for (const statement of [
        // ECR's GetAuthorizationToken takes no resource ARN, so only "*" matches it.
        new iam.PolicyStatement({ actions: ["ecr:GetAuthorizationToken"], resources: ["*"] }),
        new iam.PolicyStatement({
          actions: [
            "ecr:BatchCheckLayerAvailability",
            "ecr:InitiateLayerUpload",
            "ecr:UploadLayerPart",
            "ecr:CompleteLayerUpload",
            "ecr:PutImage",
            "ecr:BatchGetImage",
          ],
          resources: [`arn:aws:ecr:${this.region}:${this.account}:repository/${imageRepository}`],
        }),
        new iam.PolicyStatement({ actions: ["ecs:DescribeServices"], resources: [service] }),
        new iam.PolicyStatement({
          // The desired count, the load balancers and the other fields without a key stay open (0207).
          actions: ["ecs:UpdateService"],
          resources: [service],
          conditions: {
            Null: {
              "ecs:capacity-provider": "true",
              "ecs:subnet": "true",
              "ecs:task-definition": "true",
            },
            StringNotEquals: {
              "ecs:enable-ebs-volumes": "true",
              "ecs:enable-ecs-managed-tags": "true",
              "ecs:enable-service-connect": "true",
              "ecs:enable-vpc-lattice": "true",
              "ecs:propagate-tags": ["SERVICE", "TASK_DEFINITION"],
            },
          },
        }),
        new iam.PolicyStatement({
          // A Deny on "true" refuses exec without refusing a request that leaves the key out.
          effect: iam.Effect.DENY,
          actions: ["ecs:UpdateService"],
          resources: ["*"],
          conditions: { StringEquals: { "ecs:enable-execute-command": "true" } },
        }),
        new iam.PolicyStatement({
          actions: ["s3:PutObject"],
          resources: [`arn:aws:s3:::${euPagesBucket(this.account)}/*`],
          conditions: { StringEquals: { "s3:ResourceAccount": this.account } },
        }),
        new iam.PolicyStatement({
          actions: ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"],
          resources: [`arn:aws:cloudfront::${this.account}:distribution/${siteDistributionId}`],
        }),
        new iam.PolicyStatement({
          actions: ["cloudformation:DescribeStacks"],
          resources: [
            `arn:aws:cloudformation:${this.region}:${this.account}:stack/FidantSignal/*`,
            `arn:aws:cloudformation:us-east-1:${this.account}:stack/FidantPages/*`,
            `arn:aws:cloudformation:${this.region}:${this.account}:stack/FidantPagesBucket/*`,
          ],
        }),
      ]) {
        release.addToPolicy(statement);
      }
    }

    const boundary = iamArn(`policy/${deployBoundary}`);
    const deny = (props: iam.PolicyStatementProps) =>
      new iam.PolicyStatement({ effect: iam.Effect.DENY, resources: ["*"], ...props });
    new iam.ManagedPolicy(this, "DeployBoundary", {
      managedPolicyName: deployBoundary,
      statements: [
        new iam.PolicyStatement({ actions: ["*"], resources: ["*"] }),
        deny({
          // Leave out actions without iam:PermissionsBoundary, such as DeleteUser: a negated operator matches an absent key.
          actions: [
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
          conditions: { StringNotEquals: { "iam:PermissionsBoundary": boundary } },
        }),
        deny({
          actions: ["iam:DeleteRolePermissionsBoundary", "iam:DeleteUserPermissionsBoundary"],
        }),
        deny({
          actions: [
            "iam:CreatePolicyVersion",
            "iam:DeletePolicy",
            "iam:DeletePolicyVersion",
            "iam:SetDefaultPolicyVersion",
          ],
          resources: [boundary],
        }),
        deny({
          notActions: ["iam:Get*", "iam:List*", "iam:PassRole"],
          resources: [
            iamArn("role/fidant-*"),
            iamArn("role/cdk-*"),
            iamArn("role/OrganizationAccountAccessRole"),
            iamArn("role/aws-reserved/*"),
          ],
        }),
        deny({
          actions: ["iam:PassRole", "s3:*", "ecr:*", "ssm:*"],
          resources: [
            iamArn("role/cdk-fidantci-*"),
            "arn:aws:s3:::cdk-fidantci-*",
            `arn:aws:ecr:*:${this.account}:repository/cdk-fidantci-*`,
            `arn:aws:ssm:*:${this.account}:parameter/cdk-bootstrap/fidantci/*`,
          ],
        }),
        deny({
          notActions: [
            "cloudformation:Describe*",
            "cloudformation:Get*",
            "cloudformation:List*",
            "cloudformation:Detect*",
          ],
          resources: ["FidantCi", ...bootstrapStacks].map(
            (stack) => `arn:aws:cloudformation:*:${this.account}:stack/${stack}/*`,
          ),
        }),
        deny({
          actions: ["cloudformation:CreateStackRefactor", "cloudformation:ExecuteStackRefactor"],
        }),
        deny({
          actions: [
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
        }),
        deny({
          actions: [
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
        }),
        deny({
          actions: [
            "iam:*OpenIDConnectProvider*",
            "iam:*SAMLProvider*",
            "rolesanywhere:*",
            "cognito-identity:*",
            "iot:CreateRoleAlias",
            "iot:UpdateRoleAlias",
            "transfer:*",
          ],
        }),
        deny({
          actions: ["s3:*"],
          resources: [
            `arn:aws:s3:*:${this.account}:accesspoint/*`,
            `arn:aws:s3::${this.account}:accesspoint/*`,
            `arn:aws:s3-object-lambda:*:${this.account}:accesspoint/*`,
          ],
        }),
        deny({
          actions: [
            "lightsail:GetInstanceAccessDetails",
            "lightsail:DownloadDefaultKeyPair",
            "lightsail:CreateInstanceSnapshot",
            "lightsail:CreateDiskSnapshot",
            "lightsail:CreateInstancesFromSnapshot",
            "lightsail:CreateDiskFromSnapshot",
            "lightsail:CopySnapshot",
            "lightsail:ExportSnapshot",
          ],
        }),
      ],
    });
  }
}
