# 0191: The box access watch counts copies made from a snapshot

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-960
- Features: relay, hosting

This record amends 0087 (`0087-detect-ways-back-in.md`) and 0164 (`0164-boundary-denies-box-keys-and-snapshots.md`), which stay Accepted. Read them with the rows under "Replacements" from the `FidantWatch` deploy that follows this record's merge; until then the deployed watch counts what 0087 lists.

## Context

- 0164 denies deploy jobs the Lightsail calls that copy the relay box's disk. A maintainer keeps them, and 0087's watches are what shows such a call.
- "Fidant AWS box access opened" counts `CreateInstanceSnapshot`, `CreateDiskSnapshot` and `ExportSnapshot`, but not `CreateInstancesFromSnapshot`, `CreateDiskFromSnapshot` or `CopySnapshot`. Those three make a box or disk from a snapshot, or copy one, also to another Region, and each takes an automatic snapshot too (0164, Context).
- 0164 says that a maintainer's call of any of the three goes unseen. For `CreateInstancesFromSnapshot` that is wrong: "Fidant AWS code or box created" counts `CreateInstances*`. But that alarm also goes off at Fidant's own work, and an alarm already in ALARM sends nothing for a second call (0087). `CopySnapshot` to a Region other than eu-north-1 and us-east-1 may also set off "Fidant AWS write outside eu-north-1 and us-east-1", but a copy within the two doesn't.
- What a search with EC2's list calls misses. EC2 hides instances and volumes that an AWS service manages, by default "for accounts that did not have managed resources before visibility settings became available" (https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/amazon-ec2-managed-instances.html); `describe-instances` and `describe-volumes` show them with `--include-managed-resources`. `CreateStoreImageTask` "stores an AMI as a single object in an Amazon S3 bucket" in the Region of the request (https://docs.aws.amazon.com/AWSEC2/latest/APIReference/API_CreateStoreImageTask.html), and `export-image` writes a disk file to a bucket (https://docs.aws.amazon.com/vm-import/latest/userguide/start-image-export.html), in the same account (https://docs.aws.amazon.com/vm-import/latest/userguide/limits-image-export.html). A logically air-gapped vault "stores its backups in an AWS Backup service owned account" (https://docs.aws.amazon.com/aws-backup/latest/devguide/logicallyairgappedvault.html). All read 2026-12-26.

## Options considered

| Option                                                         | For                                                                               | Against                                                                                    |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Add the three names to "Fidant AWS box access opened" (chosen) | Every snapshot call of 0164 sets off one alarm, which Fidant's own releases don't | `CreateInstancesFromSnapshot` sets off two alarms. A hand deploy of `FidantWatch`          |
| Add only the two that no watch counts                          | One alarm per call                                                                | A box made from a snapshot stays hidden while "Fidant AWS code or box created" is in ALARM |
| Search for copies on a schedule                                | Finds a copy however it was made                                                  | A new role that reads every Region, for calls that the trail already logs                  |

## Decision

- "Fidant AWS box access opened" in `apps/infra/src/watch.ts` also names `CreateInstancesFromSnapshot`, `CreateDiskFromSnapshot` and `CopySnapshot`. The pattern names no event source, so EC2's `CopySnapshot` counts too. It is 670 of a filter's 1,024 characters.
- Copies that exist already are found and removed with `docs/runbooks/relay-box-copies.md`, which a maintainer runs. It holds the steps and the results, and they change there without a new record. It searches `fidant-poc` in the Regions that are on. A copy in another account, in a Region that is off, in S3 or in a logically air-gapped vault is outside the search. Each but the second needs an export to EC2 first, so the runbook looks in the buckets and the vaults before it accepts an export record.
- The search also reads Event history for the calls that make, use, share or store a copy, so a copy that was made, read and deleted in the last 90 days shows too.
- The same runbook has the check for the question that 0164 leaves open, whether Lightsail's browser SSH calls `GetInstanceAccessDetails` (FID-960). It is not answered yet.

### Replacements

| Where it says                                                                                                                                                                                | Read                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0087, The alarms, the row of "Fidant AWS box access opened": "`CreateInstanceSnapshot`, `CreateDiskSnapshot`, `ExportSnapshot`"                                                              | `CreateInstanceSnapshot`, `CreateDiskSnapshot`, `CreateInstancesFromSnapshot`, `CreateDiskFromSnapshot`, `CopySnapshot`, `ExportSnapshot` (0191)                                                  |
| 0164, Consequences: "but not `CreateInstancesFromSnapshot`, `CreateDiskFromSnapshot` or `CopySnapshot` (`apps/infra/src/watch.ts`), so a maintainer's call of any of the three goes unseen." | and, from the `FidantWatch` deploy after 0191's merge, `CreateInstancesFromSnapshot`, `CreateDiskFromSnapshot` and `CopySnapshot`, so a maintainer's call of any of the three sets it off (0191). |
| 0164, Consequences: "FID-960 finds and removes such copies."                                                                                                                                 | `docs/runbooks/relay-box-copies.md` searches the Regions that are on for such copies and removes what it finds; 0191 names what it can't see.                                                     |

## Consequences

- A maintainer deploys `FidantWatch` by hand after the merge (`docs/runbooks/fidant-watch.md`). Until then the three calls set off only what they do today.
- A copy made with EC2's other calls from an export, such as `CopyImage` or `CreateVolume`, sets off no watch by name. The export itself does, and it leaves a record in Lightsail that no call deletes.
- `SetupInstanceHttps`, which FID-960 also names as not denied, stays outside the watch and the boundary: it makes no copy of the disk.
