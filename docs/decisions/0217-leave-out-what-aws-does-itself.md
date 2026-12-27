# 0217: The service watches leave out three events that AWS makes itself

- Status: Accepted
- Date: 2026-12-27
- Linear: FID-711
- Features: hosting

This record amends 0195 (`0195-count-writes-to-used-services.md`), which stays Accepted. Read it with the rows under "Replacements".

## Context

On 2026-12-27, before the deploy that adds 0195's five service watches, a maintainer ran their patterns on the trail's last 14 days ("Checking the service watches" in `docs/runbooks/fidant-watch.md`).

- **What 0195 inferred about the callers holds.** No line had one of the four callers that it leaves out, though releases restarted signaling 24 times. In the same days the log held `CreateNetworkInterface` by the service-linked roles of ECS and of Elastic Load Balancing, under the ARNs that 0195 gives. No event lacked `readOnly`.
- **Three events come by themselves.** None is a call that anyone can make: the AWS CLI 2.43.1's models of ECS, EC2 and KMS, 1,006 calls, have none of the names.

| Event                                 | Logged caller                                                                     | How often                                                                     | What it is                                                                                                                                                                                                                                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TaskCreated`                         | `ecs.amazonaws.com`                                                               | Once for each restart by a release                                            | ECS started the task. On each day there were as many as `UpdateService` calls by `fidant-release`: 8, 1, 1, 1, 5, 7 and 1. No AWS page found names it                                                                                                                                                 |
| `NetworkInterfaceAttachmentCompleted` | `ec2.amazonaws.com`                                                               | Once for each restart, and four more, for the load balancer, in those 14 days | A new network interface is in place. Each one was made by `AWSServiceRoleForECS` for a new task, or by `AWSServiceRoleForElasticLoadBalancing` when AWS replaced one of the load balancer's own machines. No AWS page found names it                                                                  |
| `SynchronizeMultiRegionKey`           | `AWSServiceRoleForKeyManagementServiceMultiRegionKeys`, in the management account | Once a day in each of two Regions                                             | KMS copies a multi-Region key's shared properties to its replica (https://docs.aws.amazon.com/kms/latest/developerguide/ct-synchronize-multi-region-key.html). The key is the one Identity Center encrypts with. A maintainer looked it up: it was made seconds before Identity Center's instance was |

- **A release's `UpdateService` is logged with a fourth field**, `dryrun`, on all 24 lines of 90 days. The release doesn't send it, and no pattern reads it. No line had one of the four fields that "Fidant AWS code or box created" reads, so how AWS spells those is still not confirmed.

With the patterns as 0195 has them, each release that restarts signaling would set the compute alarm off, and the data alarm would go off twice a day.

## Options considered

| Option                                                   | For                                                         | Against                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leave the three out by name (chosen)                     | Hides nothing that a person can do. Fits in the patterns    | The compute pattern is then full                                                                                                                                                                                                                                                                                                                                 |
| Leave out every event that AWS makes itself, by its type | Shorter, and covers the next one                            | It would hide every kind that we haven't seen yet. `SharedSnapshotCopyInitiated`, for a shared snapshot that is being copied, may be one (https://docs.aws.amazon.com/ebs/latest/userguide/ebs-modifying-snapshot-permissions.html). The key's event isn't of that type: AWS's page shows it as `AwsApiCall`, and the other two were logged as `AwsServiceEvent` |
| Leave out the callers                                    | Covers other events by the same service                     | Hides everything that AWS logs under `ec2.amazonaws.com` or `ecs.amazonaws.com` as the caller, known or not                                                                                                                                                                                                                                                      |
| Leave the key's event out by the role's ARN as well      | A `SynchronizeMultiRegionKey` by another caller would count | Nobody else can make it, so it adds the management account's ID to the pattern for nothing                                                                                                                                                                                                                                                                       |
| Leave the alarms as they are                             | No change                                                   | An alarm that goes off at each restart teaches us to ignore it, and one held in ALARM emails nothing new (0087)                                                                                                                                                                                                                                                  |

## Decision

"Fidant AWS write to a compute service" leaves out `TaskCreated` and `NetworkInterfaceAttachmentCompleted`, and "Fidant AWS write to a data service" leaves out `SynchronizeMultiRegionKey`, each by its exact name and from any caller.

- **What leads to each event still counts.** A task that someone starts is a `RunTask` or an `UpdateService`. An attachment is a `CreateNetworkInterface` and an `AttachNetworkInterface`. A new key or a copy is a `CreateKey` or a `ReplicateKey`. Each counts unless one of 0195's four callers makes it.
- **The compute pattern is full**, at 1,023 of 1,024 characters. The next name there splits that watch in two.
- **An event that lacks `readOnly` stays uncounted.** The compute pattern has no room for the clause.

### Replacements

| Where it says                                                                                           | Read                                                                                                                                |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 0195, Decision, the first table, the compute service row: the names left out, and "931"                 | `CreateChangeSet`, `ExecuteChangeSet`, `DeleteChangeSet`, `TaskCreated` and `NetworkInterfaceAttachmentCompleted`, and 1,023 (0217) |
| 0195, Decision, the first table, the data service row: the names left out, and "792"                    | `GetAuthorizationToken` and `SynchronizeMultiRegionKey`, and 840 (0217)                                                             |
| 0195, Options considered, the `NOT EXISTS` row: "which every pattern has room for", and its last clause | Every pattern but the compute one has room. The list was empty on 2026-12-27, and no pattern gets the clause (0217)                 |
| 0195, Consequences, "Not confirmed": that the two service-linked roles are logged like EKS's            | Confirmed on 2026-12-27: both ARNs were logged as given, and the patterns left them out (0217)                                      |
| 0195, Consequences, "Not confirmed": how often AWS itself makes a write in these services               | The three events in 0217's Context, in the 14 days before 2026-12-27                                                                |

## Consequences

- No release sets one of the five alarms off, as far as 14 days of events show.
- An event that AWS starts to make itself sets an alarm off until a pull request leaves it out, once its cause is known.
