# 0151: A relay on another provider, with no hand step

- Status: Proposed
- Date: 2026-12-14
- Linear: FID-868
- Features: relay

This record amends 0139 (`0139-relay-proves-its-name.md`) from its merge: read it with the replacement under "Replacements to 0139". It becomes Accepted with the pull request that adds the first stack on another provider.

## Context

- No relay runs on another provider than AWS today. The only relay is the Stockholm relay box, a Lightsail instance that `FidantApp` makes with `apps/infra/relay/install.sh` as its user data, which `renderRelayUserData` in `apps/infra/src/user-data.ts` renders with `RELAY_ID`, `RELAY_NAME` and `APP_URL` set. `install.sh` is POSIX sh and depends on nothing AWS-specific (`AGENTS.md`), so any Ubuntu 24.04 server it runs on as root becomes a relay.
- For a relay on another provider, someone creates the server and runs `install.sh` on it by hand, for a new relay and again for each replacement of its box. 0139 lists that step under "Hand steps" and leaves it to this record. Its rule, which `AGENTS.md` keeps: "No change adds a hand step to starting a relay box, on any provider (0139)."
- 0139 also says a relay name's address comes "only from a reviewed change or from a resource that a stack in this repo owns, never from the box itself", because the name's address is what the server trusts. On a provider whose replacement changes a box's address, a replacement has no hand step only where a stack in this repo owns or reserves the address (0139, "Hand steps"). `apps/infra/src/dns.ts` publishes each relay name's address from `FidantApp`'s `Relay<Id>Ip` output, which `deploy-infra.yml` hands to the `FidantDns` deploy in the same run (0152).
- From FID-858's merge, a relay box gets its secret by signing a statement with its certificate's key (0139). So once the relay's name is in `apps/server/relays.json`, a server that runs `install.sh` with the right three settings, at an address the relay's name points at and with the relay's ports open on the provider's firewall, serves with no further step.
- `deploy-infra.yml` signs in to AWS with GitHub's OIDC token (`id-token: write`, `aws-actions/configure-aws-credentials`) and stores no cloud credential. David decided on 2026-11-26 that every deploy, to any provider, goes through infrastructure as code and the GitHub pipeline, and that a server pulling its own deploys doesn't count. The research on FID-156 (2026-11-26, its "Update 2026-11-26: deploying through IaC" sections) found STACKIT the only EU provider it looked at whose sign-in from GitHub needs no stored key, which nobody has tested live; Hetzner, UpCloud and Scaleway document no such sign-in and evroc needs a stored service-account key, so a stack for them needs a credential made by hand and kept in GitHub or AWS Secrets Manager. David judged such a stored key better than nothing but not good that day.
- CDK makes only AWS resources. A stack for another provider needs another tool, such as OpenTofu, and nothing in this repo uses one yet.
- FID-310 and FID-156 would add the first relay on another provider. Neither is decided.

## Options considered

| Option                                                                                                                                                                                                                       | For                                                                                                                                                                              | Against                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. A relay runs only where a stack in this repo, deployed by the GitHub pipeline, makes its box from `install.sh` and owns or reserves its address. A provider gets its stack in the pull request that adds its first relay. | No hand step to start or replace a box, on any provider. The address comes from a resource the stack owns, as 0139 asks. The same review and deploy path as the Stockholm relay. | A second infrastructure tool for each provider besides AWS, with its own state. The pull request that adds the first relay on a provider is larger.                                          |
| B. A workflow calls the provider's API to make or replace the server with `install.sh` as its user data, with no stack                                                                                                       | No second infrastructure tool.                                                                                                                                                   | Nothing records what exists, so the workflow must find and replace the old server itself. The address belongs to no stack, against 0139. It breaks David's decision of 2026-11-26 (Context). |
| C. Relays run only on AWS, as Lightsail instances in `FidantApp` or a stack like it in another Region                                                                                                                        | Nothing new to build or sign in to.                                                                                                                                              | Every relay shares one provider and one account, so one AWS outage or account suspension takes away every relay. It closes FID-310's question before FID-310 decides it.                     |
| D. Keep the hand install for other providers                                                                                                                                                                                 | Nothing to build.                                                                                                                                                                | A hand step for every new relay and every replacement there, against 0139's rule.                                                                                                            |

## Decision

Option A, with sign-in by GitHub's OIDC token only.

- A relay runs only where a stack in this repo, deployed by the GitHub pipeline after its pull request merges, makes its box with `install.sh` as its user data and the three settings set, as `renderRelayUserData` does for Lightsail, and opens the relay's ports on the provider's firewall, as `RelayBox` does.
- That stack owns or reserves the address the relay's name points at, apart from the box, and moves it to a new box when it replaces one, as `FidantApp` does with the Stockholm relay's static IP. How the address reaches the relay's name in DNS is FID-862's, on every provider (0152).
- A change to `install.sh` or its inputs replaces the box on every provider, as on Lightsail (0090).
- The pipeline signs in to a provider only with GitHub's OIDC token. No provider credential is made by hand or stored, in GitHub, AWS Secrets Manager or anywhere else. A provider the pipeline can't sign in to that way runs no relay.
- A provider gets its stack in the pull request that adds its first relay there, and that pull request picks the tool, such as OpenTofu. Until then no relay runs on that provider. A server set up by hand never serves as a relay.

### Replacements to 0139

| Where it says                                                                                                                                       | Read                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0139, Hand steps: "How it leaves" in the row "Create the server and run `install.sh` on it as root with `RELAY_ID`, `RELAY_NAME` and `APP_URL` set" | A relay runs only where a stack in this repo, deployed by the GitHub pipeline, makes its box and owns or reserves its address; none runs on another provider yet (0151) |

## Consequences

- No relay can start or be replaced on any provider with a hand step to make its server or run `install.sh`.
- FID-310 and FID-156 can pick only a provider the pipeline signs in to with GitHub's OIDC token. By the research of 2026-11-26 that is STACKIT alone among the EU providers looked at, untested; Hetzner, UpCloud and Scaleway are out until they offer such a sign-in.
- A provider that can't reserve an address apart from the box can't host a relay. An address that goes with its box is released when the box is replaced, and while the relay's name still points at it, whoever gets it next can pass Let's Encrypt's HTTP challenge for the name and so get the relay's secret (0139, "Who can get a relay's secret").
- The pull request that adds the first relay on another provider brings a second infrastructure tool, its state and its deploy job, and its review covers them all. Nothing in this repo changes until then.
- Nothing a user or operator sees changes now, so `docs/features.md` and the web text stay as they are.
