import { BlockList, isIPv4 } from "node:net";
import { type App, Stack } from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import { BoxStack } from "./box.ts";
import { CertsStack } from "./certs.ts";
import { CiStack } from "./ci.ts";
import {
  alertEmail,
  certificateIds,
  certificateRecords,
  deployBoundary,
  hostedZoneIds,
  mail,
  pageTargets,
  relayMasterGeneration,
  relayOutput,
  relays,
  signalName,
  signals,
  signalTargets,
  zoneNames,
} from "./config.ts";
import { DnsStack } from "./dns.ts";
import { DnssecStack } from "./dnssec.ts";
import { OrgStack } from "./org.ts";
import { PagesBucketStack, PagesStack } from "./pages.ts";
import { SignalStack } from "./signal.ts";
import { WatchStack } from "./watch.ts";

const notPublic = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  notPublic.addSubnet(network, prefix, "ipv4");
}

function relayAddressesFrom(json: string): Record<string, string> {
  const names = relays.map(({ id }) => relayOutput(id));
  const refused = `FIDANT_RELAY_OUTPUTS must hold ${names.join(", ")} from FidantApp's outputs and nothing else, each a public IPv4 address.`;
  let outputs: Record<string, unknown>;
  try {
    outputs = Object(JSON.parse(json));
  } catch (cause) {
    throw new Error(refused, { cause });
  }
  const valid =
    Object.keys(outputs).length === names.length &&
    names.every((name) => {
      const address = outputs[name];
      return typeof address === "string" && isIPv4(address) && !notPublic.check(address, "ipv4");
    });
  if (!valid) {
    throw new Error(refused);
  }
  return Object.fromEntries(relays.map(({ id }) => [id, String(outputs[relayOutput(id)])]));
}

export function addStacks(app: App, env: Record<string, string | undefined>): void {
  const account = env.CDK_DEFAULT_ACCOUNT;
  if (!account) {
    throw new Error(
      "No AWS account: sign in with `aws sso login --sso-session fidant` and pass --profile.",
    );
  }
  const dnsAccount = env.FIDANT_DNS_ACCOUNT;
  const pocAccount = env.FIDANT_POC_ACCOUNT;
  if (!dnsAccount || !pocAccount) {
    throw new Error("Set FIDANT_DNS_ACCOUNT and FIDANT_POC_ACCOUNT in apps/infra/.env.");
  }

  if (account === dnsAccount) {
    if (env.FIDANT_RELAY_OUTPUTS) {
      new DnsStack(app, "FidantDns", {
        env: { account, region: "eu-north-1" },
        terminationProtection: true,
        mail,
        relayAddresses: relayAddressesFrom(env.FIDANT_RELAY_OUTPUTS),
        signalTargets,
        pageTargets,
        certificateRecords,
      });
    } else {
      console.error(
        "FIDANT_RELAY_OUTPUTS is unset or empty, so the app has no FidantDns: docs/runbooks/infra-deploys.md gives how to set it.",
      );
    }
    new CiStack(app, "FidantCi", { env: { account, region: "eu-north-1" } });
    new DnssecStack(app, "FidantDnssec", {
      env: { account, region: "us-east-1" },
      terminationProtection: true,
      hostedZoneIds,
      alertEmail,
    });
  } else if (account === pocAccount) {
    new CiStack(app, "FidantCi", { env: { account, region: "eu-north-1" }, release: true });
    new BoxStack(app, "FidantApp", { env: { account, region: "eu-north-1" }, alertEmail });
    new CertsStack(app, "FidantPagesCerts", {
      env: { account, region: "us-east-1" },
      certificates: zoneNames.map((zone) => [zone, `www.${zone}`]),
    });
    new CertsStack(app, "FidantSignalCerts", {
      env: { account, region: "eu-north-1" },
      certificates: signals.map((signal) => [signalName(signal.id)]),
    });
    if (zoneNames.every((zone) => certificateIds.pages[zone])) {
      new PagesStack(app, "FidantPages", {
        env: { account, region: "us-east-1" },
        certificateIds: certificateIds.pages,
      });
    }
    new PagesBucketStack(app, "FidantPagesBucket", { env: { account, region: "eu-north-1" } });
    const signalCertificate = certificateIds.signal.sto;
    if (signalCertificate) {
      new SignalStack(app, "FidantSignal", {
        env: { account, region: "eu-north-1" },
        certificateId: signalCertificate,
        relayMasterGeneration,
      });
    }
  } else if (account === env.FIDANT_MGMT_ACCOUNT && env.FIDANT_ORG_ID) {
    new OrgStack(app, "FidantOrg", {
      env: { account, region: "eu-north-1" },
      orgId: env.FIDANT_ORG_ID,
      accounts: [dnsAccount, pocAccount],
    });
    new WatchStack(app, "FidantWatch", {
      env: { account, region: "eu-north-1" },
      orgId: env.FIDANT_ORG_ID,
      alertEmail,
      members: [dnsAccount, pocAccount],
    });
  } else {
    throw new Error(
      `Account ${account} is neither FIDANT_DNS_ACCOUNT nor FIDANT_POC_ACCOUNT, nor FIDANT_MGMT_ACCOUNT with FIDANT_ORG_ID set.`,
    );
  }

  for (const stack of app.node.children) {
    if (
      stack instanceof Stack &&
      !(stack instanceof CiStack) &&
      !(stack instanceof OrgStack) &&
      !(stack instanceof WatchStack)
    ) {
      iam.PermissionsBoundary.of(stack).apply(
        iam.ManagedPolicy.fromManagedPolicyArn(
          stack,
          "DeployBoundary",
          `arn:aws:iam::${account}:policy/${deployBoundary}`,
        ),
      );
    }
  }
}
