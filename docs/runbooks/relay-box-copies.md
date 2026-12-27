# Finding and removing copies of the relay box

A copy of the relay box's disk holds `relay.key`, `turn.key` and the relay's current and previous secret. Since `docs/decisions/0164-boundary-denies-box-keys-and-snapshots.md`, `fidant-deploy-boundary` refuses deploy jobs the calls that make a copy, but one that already exists stays usable to them until it is deleted for good. This runbook searches `fidant-poc` for copies in every Region that is on, and removes what it finds. What it can't see is listed under step 1. Run it once after 0164's `FidantCi` deploy, and again whenever a snapshot, an export or a box that nobody can explain shows up.

A maintainer runs every step in their own terminal, from a checkout of `main`, after `aws sso login --sso-session fidant`. An agent runs none of them.

## 1. Search

`bash docs/runbooks/relay-box-copies.sh` only reads. It asks for every place below in every Region, 12 calls at a time, which took 47 seconds on 2026-12-26. It needs AWS CLI 2.34.35 or later: with an older one, a `failed` line starts with `usage: aws`. It must end with exactly these lines, a line with the number of searches and seconds, and `Result: clean`:

```
boundary: denied
relay box: known
instance-snapshots: none
disk-snapshots: none
instances: none
disks: none
export-records: none
auto-snapshots: none
images: none
image-bin: none
ebs-snapshots: none
ebs-snapshot-bin: none
volumes: none
volume-bin: none
ec2-instances: none
copy-calls: none
region-switches: none
```

`none` means that every Region answered and that no answer held an item. `FOUND <n>` counts the items, each on a `found` line above with its place, Region, name, source and time. `UNKNOWN` means that at least one call failed, each on a `failed` line with its error, or that nothing was asked: it is never the same as `none`. The last line and the exit status say how it ended. Output without a `Result:` line means that the script was stopped, and nothing is known. The raw answers, which hold account numbers and addresses, are then still in a folder that `ls -d "${TMPDIR:-/tmp}"/relay-box-copies.*` names: delete it.

| Last line                | Exit | Meaning                                                                                                                        |
| ------------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------ |
| `Result: clean`          | 0    | Every line is as above                                                                                                         |
| `Result: FOUND <n>. ...` | 1    | Everything was read, and `<n>` items were found. Go on with step 2. `boundary` can still be `NOT DENIED`                       |
| `Result: NOT DONE. ...`  | 1    | Nothing was found, but `boundary` is `NOT DENIED`, so a deploy job can still make a copy. Deploy `FidantCi`, then search again |
| `Result: NOT KNOWN. ...` | 2    | Something could not be read, so nothing is ruled out. Search again                                                             |

| Line                 | What it reads                                                                                                             | What an item is                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boundary`           | The default version of `fidant-deploy-boundary`                                                                           | `NOT DENIED`: a deploy job can still make a copy. Deploy `FidantCi` (0164, Runbook), then search again                                                                                                                     |
| `relay box`          | The box the static IP is on, and the box `FidantApp` made                                                                 | Anything but `known`: they differ or one is unread, so `instances` counts the relay box too. Find out why first: a deploy job can move the static IP (0164)                                                                |
| `instance-snapshots` | Lightsail `get-instance-snapshots`                                                                                        | A copy of a box                                                                                                                                                                                                            |
| `disk-snapshots`     | Lightsail `get-disk-snapshots`                                                                                            | A copy of a disk, a box's system disk included                                                                                                                                                                             |
| `instances`          | Lightsail `get-instances`, without the relay box                                                                          | A replaced relay box that still runs (0044), or a box made from a snapshot                                                                                                                                                 |
| `disks`              | Lightsail `get-disks`, without the relay box's system disk                                                                | A disk that may come from a snapshot                                                                                                                                                                                       |
| `export-records`     | Lightsail `get-export-snapshot-records`                                                                                   | A snapshot that was once exported to EC2 in that Region. No call deletes a record, so it stays after the copy is gone. Step 5 says when to accept one                                                                      |
| `auto-snapshots`     | Lightsail `get-auto-snapshots`, for each box and disk that the lines `instances` and `disks` read, the relay box included | An automatic snapshot. Lightsail deletes these with their box or disk, so a box that is gone has none                                                                                                                      |
| `images`             | EC2 `describe-images`, the account's own, deprecated and disabled ones too                                                | An AMI: what an exported box becomes                                                                                                                                                                                       |
| `image-bin`          | EC2 `list-images-in-recycle-bin`                                                                                          | A deregistered AMI that can be restored                                                                                                                                                                                    |
| `ebs-snapshots`      | EC2 `describe-snapshots`, the account's own                                                                               | An EBS snapshot: what an exported disk becomes                                                                                                                                                                             |
| `ebs-snapshot-bin`   | EC2 `list-snapshots-in-recycle-bin`                                                                                       | A deleted snapshot that can be restored                                                                                                                                                                                    |
| `volumes`            | EC2 `describe-volumes`, those that an AWS service manages too                                                             | A disk made from a snapshot or an AMI. No stack makes a volume                                                                                                                                                             |
| `volume-bin`         | EC2 `list-volumes-in-recycle-bin`                                                                                         | A deleted volume that can be restored                                                                                                                                                                                      |
| `ec2-instances`      | EC2 `describe-instances`, those that an AWS service manages too                                                           | A box made from an AMI. No stack makes an EC2 instance                                                                                                                                                                     |
| `copy-calls`         | CloudTrail's Event history of the last 90 days, for the 19 calls in `COPY_CALLS` in the script                            | A call that succeeded and that makes a copy, turns on automatic snapshots, makes something from a copy, shares one or stores one outside EC2, also when the copy is gone. The line gives the call, the caller and the time |
| `region-switches`    | CloudTrail's `DisableRegion` calls of the last 90 days, in `fidant-poc` and the management account                        | A Region that was turned off, named on the line. It keeps what it holds, out of the search's sight. Turn it on again and search again                                                                                      |

- The search doesn't see:
  - a copy in another AWS account. EC2 can share an AMI or a snapshot with one, but only after an export, which leaves an `export-records` line in the Region it was made in;
  - a copy that left EC2 inside `fidant-poc`: an S3 object that `CreateStoreImageTask` or `ExportImage` wrote, or a backup in an AWS Backup logically air-gapped vault, which AWS keeps in an account of its own (0191, Context). Each needs an export first too, so step 5 looks for them before an export record is accepted;
  - a snapshot that an AWS service manages, such as those of EC2 Fast Launch: `describe-snapshots` can't ask for them;
  - a copy in a Region that was turned off more than 90 days ago, unless the line `Regions that are off, not searched` makes you turn it on. That line also lists every Region that was never on;
  - a copy that was made, read and deleted more than 90 days ago, unless it was exported.
- `RegionSetupInProgressException` on a `failed` line means that Lightsail is setting the Region up. Search again a few minutes later. Search again after any other failure too, and stop here until the search ends without one.

## 2. Find out who made it

The `copy-calls` lines say who made each copy of the last 90 days, by the role's ARN, which holds its path, with `ACCOUNT` for each account number. A caller without a role shows as the user or root account that issued its session, as an AWS service's name or as its kind, such as `IAMUser` or `Root`. A maintainer is `arn:aws:iam::ACCOUNT:role/aws-reserved/sso.amazonaws.com/...AWSReservedSSO_...`, so ask both. A role with such a name under another path isn't one. Match every other find with one, by Region and time. A `copy-calls` line that matches nothing else is a copy that was deleted or used up, and needs an explanation just the same.

Releases make boxes with `CreateInstances`, so the search leaves that call out. For a find under `instances` or `disks` without a match, set `R` to its Region and read it by hand:

```sh
R=<region>
for n in CreateInstances CreateDisk; do aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventName,AttributeValue=$n --query 'Events[].CloudTrailEvent' --output json --profile fidant-poc --region "$R" | jq -r '.[] | fromjson | [.eventTime, .eventName, (.userIdentity.sessionContext.sessionIssuer.arn // .userIdentity.invokedBy // .userIdentity.type | gsub("[0-9]{12}"; "ACCOUNT")), (.errorCode // "ok")] | @tsv' || echo "failed $n"; done; echo read
```

It prints each call's time, name, caller and error code, or `ok`, and must end with `read` and hold no `failed` line and no CLI error. A box that `arn:aws:iam::ACCOUNT:role/cdk-hnb659fds-cfn-exec-role-ACCOUNT-<region>` made during a `deploy-infra.yml` run of an explained commit is a replaced relay box that CloudFormation couldn't delete (0044).

Any other caller, or an item without a line, is unexplained.

## 3. Handle an unexplained one as a leaked relay key

Do this before step 4, because deleting the copy doesn't take back what it held. Follow steps 2 to 7 of "Fidant relay key went back" in `relay-box.md`, whether that alarm has fired or not. They are the three steps of "The secret and rotation" in `docs/decisions/0139-relay-proves-its-name.md` with what 0163 added: replace the box, save the secret's hash on the new box (0038's step 1), raise the generation only while the server's own log shows the new box's key, check that log again, then run 0038's steps 3 and 4. 0038's rotation alone doesn't end the leak.

A copy also holds the certificate key that its box had, and that key stays usable until its certificate expires, also after the rotation: someone who holds it and also answers where the server reads the relay's name could still get the new secret (0139, 0163). A box that was replaced earlier had another certificate, so this holds for an older box's copy too, until that box's certificate expires. "Fidant relay key went back" is the sign of it, so follow its steps again if it fires.

An export record is judged by its time, even when nothing else is left. The search prints when the current relay box was made. A record made after that means that the box's keys leaked, and one made after the last deploy that raised `relayMasterGeneration` means that the relay's current secret leaked too.

## 4. Delete each item

Delete one item at a time. `R` is its Region and `n` its name or ID from the `found` line. Each command must print what the last column says.

| Line                             | Command                                                                                                                                                                                                                                                                                                                                                                                   | Must print               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `instance-snapshots`             | `aws lightsail delete-instance-snapshot --instance-snapshot-name "$n" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"`                                                                                                                                                                                                                                    | `Succeeded` or `Started` |
| `disk-snapshots`                 | `aws lightsail delete-disk-snapshot --disk-snapshot-name "$n" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"`                                                                                                                                                                                                                                            | `Succeeded` or `Started` |
| `auto-snapshots`                 | Set `n` to the date and `b` to the box or disk: `aws lightsail delete-auto-snapshot --resource-name "$b" --date "$n" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"`. Then turn them off: `aws lightsail disable-add-on --add-on-type AutoSnapshot --resource-name "$b" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"` | `Succeeded` or `Started` |
| `instances`                      | The block below the table                                                                                                                                                                                                                                                                                                                                                                 | `Succeeded` or `Started` |
| `disks`                          | `aws lightsail delete-disk --disk-name "$n" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"`, once no box uses it                                                                                                                                                                                                                                         | `Succeeded` or `Started` |
| `ec2-instances`, before the rest | `aws ec2 terminate-instances --instance-ids "$n" --query 'TerminatingInstances[0].CurrentState.Name' --output text --profile fidant-poc --region "$R"`                                                                                                                                                                                                                                    | `shutting-down`          |
| `images`, before their snapshots | `aws ec2 deregister-image --image-id "$n" --query Return --output text --profile fidant-poc --region "$R"`                                                                                                                                                                                                                                                                                | `True`                   |
| `ebs-snapshots`                  | `aws ec2 delete-snapshot --snapshot-id "$n" --profile fidant-poc --region "$R" && echo gone`                                                                                                                                                                                                                                                                                              | `gone`                   |
| `volumes`                        | `aws ec2 delete-volume --volume-id "$n" --profile fidant-poc --region "$R" && echo gone`                                                                                                                                                                                                                                                                                                  | `gone`                   |

A box is deleted only when the relay box is known, by the same rule as the search's `relay box: known`, and the box to delete is another one, by Region and name together. `relay box not known, not deleted` means that the static IP isn't on the box `FidantApp` made: find out why first.

```sh
live=$(aws lightsail get-static-ip --static-ip-name fidant-relay-sto-ip --query staticIp.attachedTo --output text --profile fidant-poc --region eu-north-1)
made=$(aws cloudformation describe-stack-resources --stack-name FidantApp --query "StackResources[?ResourceType=='AWS::Lightsail::Instance' && starts_with(PhysicalResourceId, 'fidant-relay-sto-')].PhysicalResourceId" --output text --profile fidant-poc --region eu-north-1)
if [ "$live" != "$made" ] || [ "${live#fidant-relay-sto-}" = "$live" ]; then echo "relay box not known, not deleted"; elif [ "$R $n" = "eu-north-1 $live" ]; then echo "live box, not deleted"; else aws lightsail delete-instance --instance-name "$n" --query 'operations[0].status' --output text --profile fidant-poc --region "$R"; fi
```

- A Recycle Bin holds an item because a retention rule matched it, and no call deletes from the bin. `for t in EBS_SNAPSHOT EC2_IMAGE EBS_VOLUME; do aws rbin list-rules --resource-type $t --query 'Rules[].Identifier' --output text --profile fidant-poc --region "$R"; done; echo read` lists the rules, and must print only `read` once none is left. No stack makes a rule, so each one is a find: `aws rbin delete-rule --identifier <rule> --profile fidant-poc --region "$R" && echo gone` must print `gone`. Then restore the item with `aws ec2 restore-snapshot-from-recycle-bin --snapshot-id`, `restore-image-from-recycle-bin --image-id` or `restore-volume-from-recycle-bin --volume-id`, and delete it as above.
- A terminated EC2 instance stays listed for about an hour.

## 5. Search again, and accept what can't be deleted

Search again from step 1. The runbook ends with `Result: clean`, or with `Result: FOUND` when `boundary` is `denied` and every `found` line is one of these three, each explained or handled as step 3 says and written under "Runs":

- `copy-calls`, which stays for 90 days.
- `region-switches`, which stays for 90 days, once the Region it names was turned on again and a search with it on found nothing else in it. Turning the Region off again leaves a new line, so write that down too.
- `export-records`, which stays for good, once both blocks below pass. An AMI can be copied to another Region before it is stored, so both look in every Region.

Objects of more than 100 MB, older versions included, in every bucket. The box's disk holds a whole Ubuntu system, so a compressed image of it should be far larger than that:

```sh
{ l=$(aws s3api list-buckets --query 'Buckets[].Name' --output text --profile fidant-poc --region eu-north-1) && for b in $(printf '%s\n' "$l"); do c=$(aws s3api list-object-versions --bucket "$b" --query 'length(Versions[?Size > `100000000`] || `[]`)' --output json --profile fidant-poc --region eu-north-1) && echo "$c $b" || echo "failed $b"; done && echo read; } 2>&1 | sed -E 's/[0-9]{12}/ACCOUNT/g'
```

It must print one line per bucket that starts with `0 `, then `read`, and nothing else. Any other number counts objects that someone must explain or delete.

Backups in every vault, the logically air-gapped ones included:

```sh
{ l=$(aws ec2 describe-regions --query 'Regions[].RegionName' --output text --profile fidant-poc --region eu-north-1) && for r in $(printf '%s\n' "$l"); do for t in BACKUP_VAULT LOGICALLY_AIR_GAPPED_BACKUP_VAULT; do v=$(aws backup list-backup-vaults --by-vault-type $t --query 'BackupVaultList[].BackupVaultName' --output text --profile fidant-poc --region "$r") || echo "failed $r $t"; for b in $(printf '%s\n' "$v"); do c=$(aws backup list-recovery-points-by-backup-vault --backup-vault-name "$b" --query 'length(RecoveryPoints)' --output json --profile fidant-poc --region "$r") && echo "$c $r $b" || echo "failed $r $b"; done; done; echo "read $r"; done; } 2>&1 | sed -E 's/[0-9]{12}/ACCOUNT/g'
```

It must print one `read <region>` line for each Region that the search names on its first line, and besides them only lines that start with `0 `. No stack makes a vault, so any other number counts backups that someone must explain or delete. A logically air-gapped vault keeps a backup until its retention ends.

## 6. Once: does browser SSH ask for the box's temporary keys?

Answered on 2026-12-26: it does, and the boundary denies that call to deploy jobs (`docs/decisions/0194-browser-ssh-asks-for-the-temporary-keys.md`). Run this again only to see whether AWS has changed it.

1. `s=$(date +%s); echo "$s"` prints a number. Then open the relay box's browser SSH from the Lightsail console and close it once the prompt shows. "Fidant AWS box access opened" may email.
2. About 15 minutes later, in the same shell: `aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventSource,AttributeValue=lightsail.amazonaws.com --start-time "$s" --query 'Events[].CloudTrailEvent' --output json --profile fidant-poc --region eu-north-1 | jq -r '[.[] | fromjson | select((.userIdentity.sessionContext.sessionIssuer.userName // "") | startswith("AWSReservedSSO_")) | .eventName] | if length == 0 then "too early" elif index("GetInstanceAccessDetails") then "asks for them" else "does not: " + (unique | join(" ")) end'` must print one line.
   - `asks for them`: as 0194 says.
   - `does not:` and the names of the calls: run it once more 15 minutes later, since CloudTrail can deliver late. If it still says so, a new record corrects 0194.
   - `too early`: run it again a few minutes later.

## Runs

Counts and dates only, never an account ID or an address. An explained find gets its kind, its Region, its date and why it is accepted.

| Date       | Search                                                                       | Explained finds | Browser SSH   |
| ---------- | ---------------------------------------------------------------------------- | --------------- | ------------- |
| 2026-12-26 | clean: 17 Regions on, 18 off, 520 searches in 47 seconds, `boundary: denied` | none            | asks for them |
