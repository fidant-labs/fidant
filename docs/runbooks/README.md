# Runbooks

Procedures a maintainer follows by hand, one file each. The rules every runbook follows are in "Runbooks" in `docs/decisions/README.md`. The rules an agent must know without opening a runbook stay in the root `AGENTS.md`. Accepted decision records that hold their own runbooks keep them, except for the steps that 0140 moved from 0088 to `agent-app.md`.

| File                   | What it covers                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `infra-deploys.md`     | Deploying the CDK stacks by hand, the bootstraps, `deploy-infra.yml` and the `production` environment, and what `FidantApp` holds     |
| `first-deploy.md`      | The order of the first deploy across the two accounts                                                                                 |
| `fidant-ci.md`         | `FidantCi`, its roles and how to deploy it by hand                                                                                    |
| `fidant-org.md`        | `FidantOrg`, the resource control policy on both member accounts, and how to deploy it by hand                                        |
| `fidant-watch.md`      | `FidantWatch`, the organization trail and its alarms, the topic's subscribers and how to deploy it by hand                            |
| `certificates.md`      | `FidantPagesCerts` and `FidantSignalCerts`, and reading their validation records                                                      |
| `dnssec-ds-records.md` | Signing the zones and setting the DS records at the registrar                                                                         |
| `production-branch.md` | Creating the `production` branch                                                                                                      |
| `relay-box.md`         | The Stockholm relay box, its secrets and replacing it                                                                                 |
| `signaling.md`         | `FidantSignal`, the relay master and checking the running image                                                                       |
| `pages.md`             | `FidantPages`, `FidantPagesBucket` and the edge function                                                                              |
| `mail-sending.md`      | SES sending: turning mail on, pausing, checking and resuming                                                                          |
| `mail-receiving.md`    | Receiving mail at `limit@relay.fidant.se` and checking it end to end                                                                  |
| `promote-by-hand.md`   | Promoting a commit to `production` by hand                                                                                            |
| `release-failures.md`  | A skipped server image, moving `live` back, and the stops that work without a promotion                                               |
| `malicious-release.md` | Taking a bad release off fidant.se with `malicious-release.sh`: stop, clean the bucket, lift                                          |
| `agent-app.md`         | The `fidant-agent` App's keys: how a session acts as the App, setting up a laptop, what to do if a key leaks, and taking the App back |
| `claude-plugins.md`    | Installing the project's Claude Code plugins in a clone, and moving the ponytail and `fidant-workflow` pins                           |

## Older references

Decision records written before these files existed point at places in `AGENTS.md`. They now mean:

| A record says                                                   | Read                                        |
| --------------------------------------------------------------- | ------------------------------------------- |
| `AGENTS.md`, Commands, the infra bullets or the first deploy    | `infra-deploys.md`, `first-deploy.md`       |
| `AGENTS.md`, `FidantCi`                                         | `fidant-ci.md`                              |
| `AGENTS.md`, the certificates                                   | `certificates.md`                           |
| `AGENTS.md`, `FidantDnssec` or the DS records                   | `dnssec-ds-records.md`                      |
| `AGENTS.md`, `FidantApp`                                        | `infra-deploys.md`, `production-branch.md`  |
| `AGENTS.md`, the relay box's bullet                             | `relay-box.md`                              |
| `AGENTS.md`, the `FidantSignal` bullet                          | `signaling.md`                              |
| `AGENTS.md`, `FidantPages` or `FidantPagesBucket`               | `pages.md`                                  |
| `AGENTS.md`, the mail bullets                                   | `mail-sending.md`, `mail-receiving.md`      |
| `AGENTS.md`, Releasing, to promote by hand or recover a release | `promote-by-hand.md`, `release-failures.md` |
