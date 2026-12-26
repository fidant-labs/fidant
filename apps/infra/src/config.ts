export const primaryDomain = "fidant.se";
export const mailDomain = `notify.${primaryDomain}`;
export const mailRegion = "eu-north-1";
export const relayDomain = `relay.${primaryDomain}`;
export const requestDomain = relayDomain;
export const requestAddress = `limit@${requestDomain}`;
export const zoneNames = ["fidant.se", "fidant.eu", "fidant.org"];
export const siteNames = zoneNames.flatMap((zone) => [zone, `www.${zone}`]);
export const relays: readonly { id: string }[] = [{ id: "sto" }];

export function relayName(id: string): string {
  return `${id}.${relayDomain}`;
}

export function relayOutput(id: string, value = "Ip"): string {
  return `Relay${id.charAt(0).toUpperCase()}${id.slice(1)}${value}`;
}

export const signals: readonly { id: string }[] = [{ id: "sto" }];

export function signalName(id: string): string {
  return `${id}.signal.${primaryDomain}`;
}

export const imageRepository = "fidant-signal";
export const signalCluster = "fidant";
export const signalService = "fidant-signal";
export const releaseRoleName = "fidant-release";
export const deployBoundary = "fidant-deploy-boundary";
export const relayCapRoleName = "relay-cap";
export const releaseSessionSeconds = 7200;
// Names, not IDs: before any rename, deploy FidantCi trusting only the new path (apps/infra/AGENTS.md).
export const releaseWorkflow = "fidant-labs/fidant/.github/workflows/release-jobs.yml";
export const githubIssuer = "token.actions.githubusercontent.com";
// GitHub's immutable subject format: owner and repository carry their numeric IDs.
const githubRepository = "repo:fidant-labs@360211033/fidant@1468787132";
export const deploySubject = `${githubRepository}:environment:production`;
export const releaseSubject = `${githubRepository}:environment:app`;

export function euPagesBucket(account: string): string {
  return `fidant-pages-${account}-eu-north-1`;
}

// Raise to make a new relay master; the task restarts with it.
export const relayMasterGeneration = 1;

// Copied by hand from ACM's certificate ARNs.
export const certificateIds: { pages: Record<string, string>; signal: Record<string, string> } = {
  pages: {
    "fidant.se": "11748fd1-b51a-4368-bdf7-27fd30a1d526",
    "fidant.eu": "a0d54a8d-5907-494c-b89f-0181240252fa",
    "fidant.org": "768aa32e-631e-4ae0-a65b-e960835ec45d",
  },
  signal: { sto: "ebce34f6-e758-4771-af75-7fd7be208c9b" },
};

export type DnsRecord = { name: string; value: string };

// Verifies fidant.se for the fidant-labs GitHub organization (Settings → Verified and approved domains).
export const githubDomainVerification: DnsRecord = {
  name: "_gh-fidant-labs-o",
  value: "3dce6713e2",
};

export type Mail = {
  apexTxt: string[];
  mx: { priority: number; hostName: string }[];
  cnames: DnsRecord[];
  dmarc: string | undefined;
};

export const mail: Mail = {
  apexTxt: [
    "protonmail-verification=14191306dac563a6cf145d0c0777d212920f3bf6",
    "v=spf1 include:_spf.protonmail.ch ~all",
    "google-site-verification=j_NhK4gVOu5Zuhu5RISrTo5KEJ2fXd_SFm09d2rQjOs",
  ],
  mx: [
    { priority: 10, hostName: "mail.protonmail.ch" },
    { priority: 20, hostName: "mailsec.protonmail.ch" },
  ],
  cnames: [
    {
      name: "protonmail._domainkey",
      value:
        "protonmail.domainkey.dhkoy2kpqzgitcjo5lp2rla56inbsysez2ptt23kic7qovs46e27q.domains.proton.ch.",
    },
    {
      name: "protonmail2._domainkey",
      value:
        "protonmail2.domainkey.dhkoy2kpqzgitcjo5lp2rla56inbsysez2ptt23kic7qovs46e27q.domains.proton.ch.",
    },
    {
      name: "protonmail3._domainkey",
      value:
        "protonmail3.domainkey.dhkoy2kpqzgitcjo5lp2rla56inbsysez2ptt23kic7qovs46e27q.domains.proton.ch.",
    },
    // Copied by hand from the Dkim outputs of FidantApp.
    {
      name: "34qpeb7n2xavgzsxnenyhgkjd5kt75c5._domainkey.notify",
      value: "34qpeb7n2xavgzsxnenyhgkjd5kt75c5.dkim.amazonses.com.",
    },
    {
      name: "efohmshcde4wtw42tjq3dvuvknf2cozj._domainkey.notify",
      value: "efohmshcde4wtw42tjq3dvuvknf2cozj.dkim.amazonses.com.",
    },
    {
      name: "em3mbshffy5n5xqfhm4q2hgtdlfzd5ia._domainkey.notify",
      value: "em3mbshffy5n5xqfhm4q2hgtdlfzd5ia.dkim.amazonses.com.",
    },
    // Copied by hand from the RequestDkim outputs of FidantApp.
    {
      name: "zf6cf7t53luzzzybiugkb7xgtm7xlgre._domainkey.relay",
      value: "zf6cf7t53luzzzybiugkb7xgtm7xlgre.dkim.amazonses.com.",
    },
    {
      name: "iqxjrccbzc744ktlrxvw6wtmp3uwrpka._domainkey.relay",
      value: "iqxjrccbzc744ktlrxvw6wtmp3uwrpka.dkim.amazonses.com.",
    },
    {
      name: "oeur5bifiupbrgjfdvgicvewg5meq7nl._domainkey.relay",
      value: "oeur5bifiupbrgjfdvgicvewg5meq7nl.dkim.amazonses.com.",
    },
  ],
  dmarc: "v=DMARC1; p=reject",
};

// Copied by hand from FidantSignal's LoadBalancerDnsName output.
export const signalTargets: Record<string, string> = {
  sto: "fidant-signal-1565593186.eu-north-1.elb.amazonaws.com",
};

// Copied by hand from FidantPages' outputs ending in DistributionName, one per zone.
export const pageTargets: Record<string, string> = {
  "fidant.se": "d3ktv8ndtzlb7g.cloudfront.net",
  "fidant.eu": "dapuey97z9r8s.cloudfront.net",
  "fidant.org": "d2mgy0aza1ojnw.cloudfront.net",
};

// Copied by hand from FidantPages' fidant.se distribution; FidantPagesBucket lets only it read, FidantCi lets the release invalidate it.
export const siteDistributionId = "ETXWPGVQKWFNJ";

export const siteDistributionOutput = "SiteDistributionId";

// Copied by hand from `aws route53 list-hosted-zones --profile fidant-dns`; FidantDnssec signs these.
export const hostedZoneIds: Record<string, string> = {
  "fidant.se": "Z09335241R9IEYU9VDLYT",
  "fidant.eu": "Z09323213U4PW8PVU0GWR",
  "fidant.org": "Z09257402SNQGKKFL536D",
};

// Copied by hand from `aws acm describe-certificate`, under DomainValidationOptions[].ResourceRecord.
export const certificateRecords: DnsRecord[] = [
  {
    name: "_937db4927b3b55bae071f79808a4e888.fidant.se.",
    value: "_d912ee8c3adf9e6a9550c2ffb8ede4c7.wzccmgtwzk.acm-validations.aws.",
  },
  {
    name: "_6f08bf588a8e42f84be6d9a39f80b3c8.www.fidant.se.",
    value: "_0296af4596dfb5955ca959f527f41ba7.wzccmgtwzk.acm-validations.aws.",
  },
  {
    name: "_cf5a75a2f79bf19fc053d89d4d1d9bd9.fidant.eu.",
    value: "_7acbd12d240f29bb664c1c9f90b1f38e.wzccmgtwzk.acm-validations.aws.",
  },
  {
    name: "_a6c8c3b2e7c9f12d38890ef70aef6e27.www.fidant.eu.",
    value: "_c41ea245bdf156bdd8df6cbbbad6abad.wzccmgtwzk.acm-validations.aws.",
  },
  {
    name: "_062cc81580f28b524f642e66900610df.fidant.org.",
    value: "_0f22f3345a5b685d958aa644726e57a3.wzccmgtwzk.acm-validations.aws.",
  },
  {
    name: "_a568c88b528b8f7cf72a2beea55a36e2.www.fidant.org.",
    value: "_8b294111155dcd659581ad2c02003c36.wzccmgtwzk.acm-validations.aws.",
  },
  {
    name: "_3422cc2f70c992f75faae58aa426f45a.sto.signal.fidant.se.",
    value: "_0473ccf35b4cb81b45ff8ac067ac3e74.wzccmgtwzk.acm-validations.aws.",
  },
];

export const alertEmail = "budget-alert@fidant.se";

/** FidantSignal's filter counts these lines of the server's log, and FidantApp's alarm reads the count. */
export const relayKeyReturns = {
  pattern: '{ ($.event = "relay-key") && ($.returned IS TRUE) }',
  metricNamespace: "Fidant",
  metricName: "RelayKeyReturns",
};

/** FidantSignal's filter reads each relay's days left from these lines, and FidantApp's alarms read the metric. */
export const relayCertDays = {
  pattern: '{ $.event = "relay-cert" }',
  metricNamespace: "Fidant",
  metricName: "RelayCertDaysLeft",
};

/** FidantSignal's filter counts these lines of the server's log, and FidantApp's alarm reads the count. */
export const signalFull = {
  pattern: '{ ($.event = "upgrade-rejected") && ($.reason = "full") }',
  metricNamespace: "Fidant",
  metricName: "SignalFull",
};

/** 60 % of the server's `LIMITS.sockets`, times two: the load balancer counts an open socket on both its sides. */
export const signalConnectionsWarning = 1200;

export const boxAllowanceBytes = 2_000_000_000_000;
export const overageUsdPerGb = 0.09;
export const relayOverageBudgetUsd = 20;
