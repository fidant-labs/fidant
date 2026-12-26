# 0207: The release role may only restart the service, as far as AWS can tell

- Status: Proposed
- Date: 2026-12-26
- Linear: FID-1012
- Features: hosting

This record merges as Proposed with FID-1012's pull request, which holds the policy, and amends 0023 (`0023-hosting-off-the-box.md`), which stays Accepted, from that merge: read it with the rows under "Replacements to 0023". AWS applies the policy only once a maintainer has deployed `FidantCi` by hand. After a release has restarted the service under it (`docs/runbooks/fidant-ci.md`), a maintainer sets this record Accepted in the pull request that records that run. It changes no invariant and nothing in what counts as a leak.

## Context

- A release restarts the signaling service with `aws ecs update-service --cluster fidant --service fidant-signal --force-new-deployment` and passes no other setting (`.github/workflows/release-jobs.yml`). A call with any other argument fails the release's tests (`apps/e2e/src/release-harness.ts`).
- UpdateService also takes the task definition, the network, the desired count and more. The release role could set all of them but exec, so whoever took over the release job could go back to an older task definition, move the service to another network or stop it.
- IAM can limit a call only by the condition keys the action has. UpdateService's own keys, from the "Condition keys" column of the [Service Authorization Reference](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonelasticcontainerservice.html), with the value formats from [How Amazon ECS works with IAM](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/security_iam_service-with-iam.html), both read on 2026-12-26:

| Key                                                                                                                                         | Value                                  | Evaluation types on the ECS page |
| ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------- |
| `ecs:task-definition`                                                                                                                       | the task definition's ARN              | ARN, Null                        |
| `ecs:capacity-provider`                                                                                                                     | the capacity provider's ARN            | ARN, Null                        |
| `ecs:namespace`                                                                                                                             | the Service Connect namespace's ARN    | ARN, Null                        |
| `ecs:subnet`                                                                                                                                | the subnets                            | String                           |
| `ecs:auto-assign-public-ip`, `ecs:enable-execute-command`, `ecs:enable-service-connect`, `ecs:enable-ebs-volumes`, `ecs:enable-vpc-lattice` | `true` or `false`                      | String                           |
| `ecs:enable-ecs-managed-tags`, which the ECS page calls `ecs:enable-managed-tags`                                                           | `true` or `false`                      | String                           |
| `ecs:propagate-tags`                                                                                                                        | `TASK_DEFINITION`, `SERVICE` or `NONE` | String                           |
| `ecs:task-cpu`, `ecs:task-memory`                                                                                                           | the task's CPU and memory              | Integer                          |

- A call can leave a field out. For IAM's `Null` operator, `true` means "the key doesn't exist" ([condition operators](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_condition_operators.html), read on 2026-12-26), and a negated operator such as `StringNotEquals` matches an absent key.
- No page read says whether ECS leaves a key out when the call leaves its field out, or fills it with a default or with the service's current value. An example on the [ECS Exec](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/ecs-exec.html) page allows UpdateService only when `ecs:enable-execute-command` equals `false`, which hints that ECS may fill in the `true` or `false` keys. The [UpdateService](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_UpdateService.html) page says that ECS resolves a task definition named without a revision to its latest one "before authorization". It says nothing about a call that names none.

## Options considered

| Option                                                                                                                           | For                                                                                             | Against                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Leave the role as it is                                                                                                          | No release can break                                                                            | AWS refuses only exec                                                                                                              |
| Pin the allowed values, for example the task definition's family or the subnets' IDs                                             | Holds whatever ECS fills in                                                                     | A family doesn't refuse an older revision. The IDs come from `FidantSignal`, so the role would need a hand deploy when they change |
| Require every key to be absent                                                                                                   | One rule for all                                                                                | Refuses every restart if ECS fills in a single `false`                                                                             |
| Require the keys that name a thing to be absent, and refuse the `true` or `false` keys only when they turn something on (chosen) | A filled-in default can't refuse a restart, and an older revision or another network is refused | Three keys still rest on ECS leaving them out                                                                                      |
| Take UpdateService from the job and let a function of ours restart the service                                                   | Would also cover what no key does                                                               | A new function with a role of its own, to guard a job that can already choose the image the server runs                            |

## Decision

- The release role's Allow on `ecs:UpdateService` holds only when `ecs:task-definition`, `ecs:subnet` and `ecs:capacity-provider` are absent, `ecs:enable-ebs-volumes`, `ecs:enable-ecs-managed-tags`, `ecs:enable-service-connect` and `ecs:enable-vpc-lattice` are not `true`, and `ecs:propagate-tags` is neither `SERVICE` nor `TASK_DEFINITION` (`apps/infra/src/ci.ts`). The Deny on exec stays as it is. `apps/infra/src/stacks.test.ts` pins the statements.
- A network configuration must name its subnets ([AwsVpcConfiguration](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_AwsVpcConfiguration.html), read on 2026-12-26), so `ecs:subnet` also covers the security groups and the public address. `ecs:auto-assign-public-ip` is left out: the service has a public address, so refusing either value could refuse a restart.
- `ecs:namespace`, `ecs:task-cpu` and `ecs:task-memory` are left out. A namespace does nothing while Service Connect is off, and UpdateService has no field for CPU or memory: they come from the task definition.

### Replacements to 0023

| Where 0023 says                                                                                                                             | Read                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "`ecs:DescribeServices` and `ecs:UpdateService` on the service `fidant-signal` in the cluster `fidant`."                                    | `ecs:DescribeServices` on the service `fidant-signal` in the cluster `fidant`, and `ecs:UpdateService` on it only under the conditions in 0207's Decision.                                                                     |
| "IAM cannot hold the release role to one task. `ecs:UpdateService` has no condition key for the desired count, so the role could raise it." | IAM cannot hold the release role to one task. `ecs:UpdateService` has no condition key for the desired count, so the role could raise it or set it to 0. Nor has it one for the other settings that 0207's Consequences lists. |

## Consequences

- AWS can't limit these UpdateService fields, because no key covers them: the desired count, so the role can still stop the server, the load balancers, where "You can remove existing `loadBalancers` by passing an empty list", the service registries, the deployment configuration and controller, the platform version, the health check grace period, placement, Availability Zone rebalancing, gateway connectors and monitoring.
- The role can still push an image, move `live` to it and restart the service, because a release does just that. So this doesn't stop someone who took over the release job from running code of their own as the server. It keeps them to the current task definition, with its roles and secrets, and to the current network.
- Everything about the keys here comes from AWS's pages. If ECS fills in one of the three keys that must be absent, AWS refuses every restart. A release that needs one then ends red with `could not start a deployment`, moves `live` back and doesn't upload the web client. `docs/runbooks/fidant-ci.md` has the check and the way back.
- A release that needs another UpdateService argument can need the role changed and `FidantCi` deployed by hand first.
