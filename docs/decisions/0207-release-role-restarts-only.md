# 0207: The release role restarts the service, without a new task definition or network

- Status: Accepted
- Date: 2026-12-27
- Linear: FID-1012
- Features: hosting

This record merged as Proposed with FID-1012's pull request, which holds the policy, and amends 0023 (`0023-hosting-off-the-box.md`), which stays Accepted, from that merge: read it with the rows under "Replacements to 0023". It was accepted on 2026-12-27, after a release had restarted the service under the policy, and from then it also amends 0195 (`0195-count-writes-to-used-services.md`), which stays Accepted too: read it with the row under "Replacements to 0195". "Trial against AWS" has the result and what is still untried. It changes no invariant and nothing in what counts as a leak.

## Context

- A release restarts the signaling service with `aws ecs update-service --cluster fidant --service fidant-signal --force-new-deployment` and passes no other setting (`.github/workflows/release-jobs.yml`). A call with any other argument fails the release's tests (`apps/e2e/src/release-harness.ts`).
- UpdateService also takes the task definition, the network, the desired count and more. The release role could set all of them but exec, so whoever took over the release job could go back to an older task definition, move the service to another network or stop it.
- IAM can limit a call only by the condition keys the action has. UpdateService's own keys, from the "Condition keys" column of the [Service Authorization Reference](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonelasticcontainerservice.html), with the value formats from [How Amazon ECS works with IAM](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/security_iam_service-with-iam.html), both read on 2026-12-26:

| Key                                                                                                            | Value                                  | Type in the Reference | Evaluation types on the ECS page |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------- | --------------------- | -------------------------------- |
| `ecs:task-definition`                                                                                          | the task definition's ARN              | ARN                   | ARN, Null                        |
| `ecs:capacity-provider`                                                                                        | the capacity provider's ARN            | ArrayOfARN            | ARN, Null                        |
| `ecs:namespace`                                                                                                | the Service Connect namespace's ARN    | ARN                   | ARN, Null                        |
| `ecs:subnet`                                                                                                   | the subnets                            | ArrayOfString         | String                           |
| `ecs:enable-execute-command`, `ecs:enable-service-connect`, `ecs:enable-ebs-volumes`, `ecs:enable-vpc-lattice` | `true` or `false`                      | String                | String                           |
| `ecs:auto-assign-public-ip`                                                                                    | `true` or `false`                      | Bool                  | String                           |
| `ecs:enable-ecs-managed-tags`, which the ECS page calls `ecs:enable-managed-tags`                              | `true` or `false`                      | Bool                  | String                           |
| `ecs:propagate-tags`                                                                                           | `TASK_DEFINITION`, `SERVICE` or `NONE` | String                | String                           |
| `ecs:task-cpu`, `ecs:task-memory`                                                                              | the task's CPU and memory              | Numeric               | Integer                          |

- A call can leave a field out. For IAM's `Null` operator, `true` means "the key doesn't exist" ([condition operators](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_elements_condition_operators.html), read on 2026-12-26), and a negated operator such as `StringNotEquals` matches an absent key.
- No page read says whether ECS leaves a key out when the call leaves its field out, or fills it with a default or with the service's current value. An example on the [ECS Exec](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/ecs-exec.html) page allows UpdateService only when `ecs:enable-execute-command` equals `false`, which hints that ECS may fill in the `true` or `false` keys. The [UpdateService](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_UpdateService.html) page (read on 2026-12-26) says: "When a task definition revision is not specified, authorization will occur using the latest revision of a task definition." It is unclear whether that also covers a call that names no task definition at all, as a release's doesn't. If it does, the key is there on every call, and a policy that wants it absent refuses every restart.

## Options considered

| Option                                                                                                                             | For                                                                                                                      | Against                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leave the role as it is                                                                                                            | No release can break                                                                                                     | AWS refuses only exec                                                                                                                                    |
| Pin the allowed values, for example the task definition's family or the subnets' IDs                                               | Holds whatever ECS fills in                                                                                              | A family doesn't refuse an older revision. The IDs come from `FidantSignal`, so the role would need a hand deploy when they change                       |
| Require every key to be absent                                                                                                     | One rule for all                                                                                                         | Refuses every restart if ECS fills in a single `false`                                                                                                   |
| A condition on every key whose setting a release leaves alone                                                                      | Looks complete                                                                                                           | Most of them refuse only what ECS or a missing right refuses already, and each is one more key that can refuse a restart or has two names on AWS's pages |
| A condition only where nothing else refuses the change: no task definition, no subnets, and Service Connect not turned on (chosen) | Refuses an older revision, another network and Service Connect's proxy container, with the fewest keys to be wrong about | Two keys still rest on ECS leaving them out                                                                                                              |
| Take UpdateService from the job and let a function of ours restart the service                                                     | Would also cover what no key does                                                                                        | A new function with a role of its own, to guard a job that can already choose the image the server runs                                                  |

## Decision

- The release role's Allow on `ecs:UpdateService` holds only when `ecs:task-definition` and `ecs:subnet` are absent and `ecs:enable-service-connect` is not `true` (`apps/infra/src/ci.ts`). The Deny on exec stays as it is. `apps/infra/src/stacks.test.ts` pins the statements.
- Each of the three refuses a change only if ECS sends the key, under that name, when the call sets the field. AWS's pages say it does; nothing here has tried it.
- A network configuration must name its subnets ([AwsVpcConfiguration](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_AwsVpcConfiguration.html), read on 2026-12-26), so `ecs:subnet` also covers the security groups and the public address.
- The other keys are left out (the linked pages read on 2026-12-26):
  - `ecs:capacity-provider`: ECS takes only providers [already associated with the cluster](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_CapacityProviderStrategyItem.html), `FidantSignal` associates none, and the role can't associate one.
  - `ecs:enable-ebs-volumes`: a [volume configuration](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_ServiceManagedEBSVolumeConfiguration.html) must name an infrastructure role, and [passing one](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/infrastructure_IAM_role.html) takes `iam:PassRole`, which the release role lacks.
  - `ecs:enable-vpc-lattice`: a [VPC Lattice configuration](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_VpcLatticeConfiguration.html) must name an infrastructure role too.
  - `ecs:enable-ecs-managed-tags` and `ecs:propagate-tags`: tags grant nothing here, because no policy in `apps/infra` reads one.
  - `ecs:auto-assign-public-ip`: the service has a public address, so refusing either value could refuse a restart.
  - `ecs:namespace`: a namespace does nothing while Service Connect is off.
  - `ecs:task-cpu` and `ecs:task-memory`: UpdateService has no field for them; they come from the task definition.

### Replacements to 0023

| Where 0023 says                                                                                                                             | Read                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "`ecs:DescribeServices` and `ecs:UpdateService` on the service `fidant-signal` in the cluster `fidant`."                                    | `ecs:DescribeServices` on the service `fidant-signal` in the cluster `fidant`, and `ecs:UpdateService` on it only under the conditions in 0207's Decision.                                                                     |
| "IAM cannot hold the release role to one task. `ecs:UpdateService` has no condition key for the desired count, so the role could raise it." | IAM cannot hold the release role to one task. `ecs:UpdateService` has no condition key for the desired count, so the role could raise it or set it to 0. Nor has it one for the other settings that 0207's Consequences lists. |

### Replacements to 0195

| Where 0195 says                                                                                                                                                                                                        | Read                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decision: "`fidant-release` may call `UpdateService` with more than a restart: it can stop the service with a desired count of 0, or run an older task definition, on another network or behind another target group." | `fidant-release` may call `UpdateService` with more than a restart: it can stop the service with a desired count of 0, or run it behind another target group. Its policy refuses an older task definition and another network if ECS sends the keys (0207). The watch still looks for all four, though how AWS logs them is not confirmed (0217). |

### Trial against AWS

On 2026-12-27 a maintainer deployed `FidantCi` in `fidant-poc` from `09356c59`, as `docs/runbooks/fidant-ci.md` says. IAM's simulator gave the runbook's six answers for the policy before the deploy and for the role after it. The release of `74947451` ([run 52143187116](https://github.com/fidant-labs/fidant/actions/runs/52143187116)) then restarted the service: the command in the runbook's step 4 printed `1` for its log, for a line from 17:16:51 UTC.

So ECS sent neither `ecs:task-definition` nor `ecs:subnet` for a call that left both fields out, because the policy allows the call only without them.

Still untried: whether AWS refuses a real call that names a task definition or a subnet, or turns on Service Connect. The simulator says that the policy refuses those keys, not that ECS sends them.

## Consequences

- AWS can't limit these UpdateService fields, because no key covers them: the desired count, so the role can still stop the server, the load balancers, where "You can remove existing `loadBalancers` by passing an empty list", the service registries, the deployment configuration and controller, the platform version, the health check grace period, placement, Availability Zone rebalancing, gateway connectors and monitoring.
- The role can still push an image, move `live` to it and restart the service, because a release does just that. So this doesn't stop someone who took over the release job from running code of their own as the server. If ECS sends the keys as its pages describe, it keeps them to the current task definition, with its roles and secrets, and to the current network.
- The role can still turn managed tags and tag propagation on or off.
- If ECS ever fills in `ecs:task-definition` or `ecs:subnet` when a call leaves them out, AWS refuses every restart. A release that needs one then ends red with `could not start a deployment`, moves `live` back and doesn't upload the web client, while the old task keeps running. Later releases end the same way until the role is put back. IAM's simulator can't show this, because the person who runs it chooses the keys, so only a release that restarts the service does. `docs/runbooks/fidant-ci.md` has the checks before and after the deploy, and the way back.
- A release that needs another UpdateService argument can need the role changed and `FidantCi` deployed by hand first.
