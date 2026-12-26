# Finding and removing copies of the relay box

A copy of the relay box's disk holds `relay.key`, `turn.key` and the relay's current and previous secret. Since `docs/decisions/0164-boundary-denies-box-keys-and-snapshots.md`, `fidant-deploy-boundary` refuses deploy jobs the calls that make a copy, but one that already exists stays usable to them until it is deleted for good. This runbook finds the copies in `fidant-poc` in every Region that is on, and removes them. Run it once after 0164's `FidantCi` deploy, and again whenever a snapshot, an export or a box that nobody can explain shows up.

A maintainer runs every step in their own terminal, from a checkout of `main`, after `aws sso login --sso-session fidant`. An agent runs none of them.

## 1. Search

`bash docs/runbooks/relay-box-copies.sh` only reads. It asks for every place below in every Region at once, 12 calls at a time, and takes about a minute. It must end with exactly these lines, a line with the number of searches and seconds, and `Result: clean`:

```
boundary: denied
relay box: known
instance-snapshots: none
disk-snapshots: none
auto-snapshots: none
instances: none
disks: none
export-records: none
images: none
image-bin: none
ebs-snapshots: none
ebs-snapshot-bin: none
volumes: none
volume-bin: none
ec2-instances: none
region-switches: none
```

`none` means that every Region answered and that no answer held an item. `FOUND <n>` counts the items, each on a `found` line above with its place, Region, name, source and time. `UNKNOWN` means that at least one call failed, each on a `failed` line with its error: it is never the same as `none`. The script exits with 0 for `clean`, 1 for a find and 2 when something could not be read.

| Line                 | What it reads                                                                                              | What an item is                                                                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boundary`           | The default version of `fidant-deploy-boundary`                                                            | `NOT DENIED`: a deploy job can still make a copy. Deploy `FidantCi` (0164, Runbook), then search again                                                      |
| `relay box`          | The box the static IP is on, and the box `FidantApp` made                                                  | Anything but `known`: they differ or one is unread, so `instances` counts the relay box too. Find out why first: a deploy job can move the static IP (0164) |
| `instance-snapshots` | Lightsail `get-instance-snapshots`                                                                         | A copy of a box                                                                                                                                             |
| `disk-snapshots`     | Lightsail `get-disk-snapshots`                                                                             | A copy of a disk, a box's system disk included                                                                                                              |
| `auto-snapshots`     | Lightsail `get-auto-snapshots`, for each box and disk that the next two lines read, the relay box included | An automatic snapshot. Lightsail deletes these with their box or disk, so a box that is gone has none                                                       |
| `instances`          | Lightsail `get-instances`, without the relay box                                                           | A replaced relay box that still runs (0044), or a box made from a snapshot                                                                                  |
| `disks`              | Lightsail `get-disks`, without the relay box's system disk                                                 | A disk that may come from a snapshot                                                                                                                        |
| `export-records`     | Lightsail `get-export-snapshot-records`                                                                    | A snapshot that was once exported to EC2 in that Region. No call deletes a record, so it stays after the copy is gone                                       |
| `images`             | EC2 `describe-images`, the account's own, deprecated and disabled ones too                                 | An AMI: what an exported box becomes                                                                                                                        |
| `image-bin`          | EC2 `list-images-in-recycle-bin`                                                                           | A deregistered AMI that can be restored                                                                                                                     |
| `ebs-snapshots`      | EC2 `describe-snapshots`, the account's own                                                                | An EBS snapshot: what an exported disk becomes                                                                                                              |
| `ebs-snapshot-bin`   | EC2 `list-snapshots-in-recycle-bin`                                                                        | A deleted snapshot that can be restored                                                                                                                     |
| `volumes`            | EC2 `describe-volumes`                                                                                     | A disk made from a snapshot or an AMI. No stack makes a volume                                                                                              |
| `volume-bin`         | EC2 `list-volumes-in-recycle-bin`                                                                          | A deleted volume that can be restored                                                                                                                       |
| `ec2-instances`      | EC2 `describe-instances`                                                                                   | A box made from an AMI. No stack makes an EC2 instance                                                                                                      |
| `region-switches`    | CloudTrail's `DisableRegion` calls of the last 90 days, in `fidant-poc` and the management account         | A Region that was turned off. It keeps what it holds, out of the search's sight. Turn it on again and search again                                          |

- The search doesn't see a copy in another AWS account. EC2 can share an AMI or a snapshot with one, but only after an export, which leaves an `export-records` line in the Region it was made in.
- `RegionSetupInProgressException` on a `failed` line means that Lightsail is setting the Region up. Search again a few minutes later. Search again after any other failure too, and stop here until the search ends without one.

## 2. Find out who made it

For each Region that a `found` line names, read the calls that make a copy or something from one. Event history keeps 90 days, so an older item has no line. Set `R` to the Region first:

```sh
R=<region>
for n in CreateInstanceSnapshot CreateDiskSnapshot CopySnapshot ExportSnapshot CreateInstancesFromSnapshot CreateInstances CreateDiskFromSnapshot EnableAddOn CreateCloudFormationStack RunInstances CreateImage CopyImage CreateSnapshot CreateSnapshots CreateVolume; do aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventName,AttributeValue=$n --query 'Events[].CloudTrailEvent' --output json --profile fidant-poc --region "$R" | jq -r '.[] | fromjson | [.eventTime, .eventSource, .eventName, (.userIdentity.sessionContext.sessionIssuer.userName // .userIdentity.invokedBy // .userIdentity.type), (.errorCode // "ok")] | @tsv'; done; echo read
```

It prints each call's time, service, name, caller and error code, or `ok`, and must end with `read` and hold no CLI error. A caller that starts with `AWSReservedSSO_` is a maintainer: ask both. Any other caller, or an item without a line, is unexplained.

## 3. Handle an unexplained one as a leaked relay key

Do this before step 4, because deleting the copy doesn't take back what it held. Follow steps 1 to 3 of "The secret and rotation" in `docs/decisions/0139-relay-proves-its-name.md`: replace the box, raise the generation once the relay's name serves the new certificate, then run 0038's steps 3 and 4. 0038's rotation alone doesn't end the leak.

An export record is judged by its time, even when nothing else is left. The search prints when the current relay box was made. A record made after that means that the box's keys leaked, and one made after the last deploy that raised `relayMasterGeneration` means that the relay's current secret leaked too.

## 4. Delete each item

Delete one item at a time. `R` is its Region and `n` its name or ID from the `found` line. Each command must print what the last column says.

| Line                             | Command                                                                                                                                                                                                                                                                                                                                                                                   | Must print               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `instance-snapshots`             | `aws lightsail delete-instance-snapshot --instance-snapshot-name "$n" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"`                                                                                                                                                                                                                                    | `Succeeded` or `Started` |
| `disk-snapshots`                 | `aws lightsail delete-disk-snapshot --disk-snapshot-name "$n" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"`                                                                                                                                                                                                                                            | `Succeeded` or `Started` |
| `auto-snapshots`                 | Set `n` to the date and `b` to the box or disk: `aws lightsail delete-auto-snapshot --resource-name "$b" --date "$n" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"`. Then turn them off: `aws lightsail disable-add-on --add-on-type AutoSnapshot --resource-name "$b" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"` | `Succeeded` or `Started` |
| `instances`                      | `live=$(aws lightsail get-static-ip --static-ip-name fidant-relay-sto-ip --query staticIp.attachedTo --output text --profile fidant-poc --region eu-north-1); case "$live" in "$n") echo "live box, not deleted";; fidant-relay-sto-*) aws lightsail delete-instance --instance-name "$n" --query 'operations[0].status' --output text --profile fidant-poc --region "$R";; esac`         | `Succeeded` or `Started` |
| `disks`                          | `aws lightsail delete-disk --disk-name "$n" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"`, once no box uses it                                                                                                                                                                                                                                         | `Succeeded` or `Started` |
| `ec2-instances`, before the rest | `aws ec2 terminate-instances --instance-ids "$n" --query 'TerminatingInstances[0].CurrentState.Name' --output text --profile fidant-poc --region "$R"`                                                                                                                                                                                                                                    | `shutting-down`          |
| `images`, before their snapshots | `aws ec2 deregister-image --image-id "$n" --query Return --output text --profile fidant-poc --region "$R"`                                                                                                                                                                                                                                                                                | `True`                   |
| `ebs-snapshots`                  | `aws ec2 delete-snapshot --snapshot-id "$n" --profile fidant-poc --region "$R" && echo gone`                                                                                                                                                                                                                                                                                              | `gone`                   |
| `volumes`                        | `aws ec2 delete-volume --volume-id "$n" --profile fidant-poc --region "$R" && echo gone`                                                                                                                                                                                                                                                                                                  | `gone`                   |

- A Recycle Bin holds an item because a retention rule matched it, and no call deletes from the bin. `for t in EBS_SNAPSHOT EC2_IMAGE EBS_VOLUME; do aws rbin list-rules --resource-type $t --query 'Rules[].Identifier' --output text --profile fidant-poc --region "$R"; done; echo read` lists the rules, and must print only `read` once none is left. No stack makes a rule, so each one is a find: `aws rbin delete-rule --identifier <rule> --profile fidant-poc --region "$R" && echo gone` must print `gone`. Then restore the item with `aws ec2 restore-snapshot-from-recycle-bin --snapshot-id`, `restore-image-from-recycle-bin --image-id` or `restore-volume-from-recycle-bin --volume-id`, and delete it as above.
- An export record can't be deleted. Once it is explained or handled, it stays in every later search as a `FOUND`, so write it under "Runs".
- A terminated EC2 instance stays listed for about an hour.
- Then search again from step 1. Only `Result: clean`, or a find of nothing but export records that "Runs" explains, ends this runbook.

## 5. Once: does browser SSH ask for the box's temporary keys?

0164 leaves open whether Lightsail's browser SSH calls `GetInstanceAccessDetails`, which the boundary denies to deploy jobs.

1. `s=$(date +%s); echo "$s"` prints a number. Then open the relay box's browser SSH from the Lightsail console and close it once the prompt shows. "Fidant AWS box access opened" may email.
2. About 15 minutes later, in the same shell: `aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventSource,AttributeValue=lightsail.amazonaws.com --start-time "$s" --query 'Events[].CloudTrailEvent' --output json --profile fidant-poc --region eu-north-1 | jq -r '[.[] | fromjson | select((.userIdentity.sessionContext.sessionIssuer.userName // "") | startswith("AWSReservedSSO_")) | .eventName] | if length == 0 then "too early" elif index("GetInstanceAccessDetails") then "asks for them" else "does not: " + (unique | join(" ")) end'` must print one line.
   - `asks for them`: browser SSH needs the call, so the boundary keeps a deploy job's console session out too. A pull request then removes the "may still reach browser SSH" caveats from `docs/how-fidant-works.md` and `relay-box.md`, with a record that amends 0164 and 0090.
   - `does not:` and the names of the calls: the caveats stay. Run it once more 15 minutes later first, since CloudTrail can deliver late.
   - `too early`: run it again a few minutes later.

## Runs

Counts and dates only, never an account ID or an address.

| Date        | Search | Browser SSH |
| ----------- | ------ | ----------- |
| Not run yet |        |             |
