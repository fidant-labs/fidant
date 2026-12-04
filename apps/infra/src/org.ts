import { LegacyStackSynthesizer, Stack, type StackProps } from "aws-cdk-lib";
import { CfnPolicy } from "aws-cdk-lib/aws-organizations";
import type { Construct } from "constructs";
import { deploySubject, githubIssuer, releaseSubject } from "./config.ts";

export type OrgStackProps = StackProps & { orgId: string; accounts: string[] };

export class OrgStack extends Stack {
  constructor(scope: Construct, id: string, props: OrgStackProps) {
    // The management account has no CDK bootstrap; this synthesizer deploys with the CLI's own sign-in.
    super(scope, id, { ...props, synthesizer: new LegacyStackSynthesizer() });
    if (!/^o-[a-z0-9]{10,32}$/.test(props.orgId)) {
      throw new Error(
        "FIDANT_ORG_ID is not an organization ID (o- and 10 to 32 letters or digits).",
      );
    }

    const sub = `${githubIssuer}:sub`;
    const deny = (sid: string, action: string | string[], condition: object) => ({
      Sid: sid,
      Effect: "Deny",
      Principal: "*",
      Action: action,
      Resource: "*",
      Condition: condition,
    });
    new CfnPolicy(this, "IdentityPerimeter", {
      name: "fidant-identity-perimeter",
      type: "RESOURCE_CONTROL_POLICY",
      targetIds: props.accounts,
      content: {
        Version: "2012-10-17",
        Statement: [
          deny(
            "R1",
            [
              "sts:AssumeRole",
              "sts:DecodeAuthorizationMessage",
              "sts:GetAccessKeyInfo",
              "sts:GetFederationToken",
              "sts:GetServiceBearerToken",
              "sts:GetSessionToken",
              "sts:SetContext",
              "s3:*",
              "kms:*",
              "secretsmanager:*",
              "ecr:*",
            ],
            {
              StringNotEqualsIfExists: { "aws:PrincipalOrgID": props.orgId },
              BoolIfExists: { "aws:PrincipalIsAWSService": "false" },
            },
          ),
          deny("R2", "sts:AssumeRoleWithWebIdentity", {
            StringNotEquals: { [sub]: [deploySubject, releaseSubject] },
            Null: { [sub]: "false" },
          }),
          deny("R3", "sts:AssumeRoleWithWebIdentity", { Null: { [sub]: "true" } }),
        ],
      },
    });
  }
}
