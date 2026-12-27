# Deploying FidantWatch

- `FidantWatch` (the management account, eu-north-1) holds the organization trail `fidant-watch`, which logs every read and write management event of the three accounts, in every Region, to its own bucket, which deletes each object 90 days after it was written, and to a CloudWatch Logs log group that keeps events 90 days. It also holds sixteen metric filters on that log group, each with an alarm of the same name, "Fidant AWS ...", that emails the topic "Fidant AWS" (`docs/decisions/0087-detect-ways-back-in.md`). Member accounts can't change or stop the trail. Its first deploy is 0087's runbook.
- Fourteen alarms go off when a call that their patterns name is logged: a new stack, in `fidant-dns`, in `fidant-poc` or elsewhere, new code or a new box, an API, automation or CloudFormation hook, access to a box, a box's ports changed by anyone but the relay cost cap's role `relay-cap` (`relayCapRoleName` in `apps/infra/src/config.ts`) or an IAM write to that role, data or logs shared out of an account, a changed DNS record, DNSSEC signing, CloudFront distribution or web ACL, a certificate requested or exported, a change to the signaling load balancer's listener or rules or a VPC peering or route, a changed IAM identity, a change in IAM Identity Center or in IAM's account access manager (`docs/decisions/0193-watch-identity-center.md`), a changed trail, or a write outside eu-north-1 and us-east-1.
- The fifteenth, "Fidant AWS write to an unused service", goes off at a write in `fidant-dns` or `fidant-poc` to a service outside `usedServices` in `apps/infra/src/watch.ts`, which `apps/infra/src/watch.test.ts` keeps equal to the services the member stacks use, so a pull request that adds one to a stack adds it there too, and the watch counts every write to that service from the deploy of its merge until `FidantWatch` is deployed from that merge. While that, or another write it counts, such as the console's or AWS's own writes in an unused service, a maintainer's own work there, or a used service's writes logged under a source not in `usedServices` (`apps/infra/AGENTS.md`), keeps it in ALARM, only 0087's "Finding the calls behind an alarm" shows new writes.
- The sixteenth, "Fidant AWS trail silent", goes off when the trail logs nothing for 3 hours. The only events known to keep it quiet are the relay cost cap's calls every 5 minutes, so the cap isn't removed or slowed before another steady source is shown.
- The watches don't see other calls to the services the member stacks use, and the calls they name are not all of those services' write calls that open a way in or send data out, which a follow-up issue reviews; nor do they see data events such as S3 object writes, which the trail doesn't log, a way made before the trail logged, or what is done inside the relay box (0087, Consequences).
- The new stack watches know each account's stacks by name and Region, from `ownStacks` in `apps/infra/src/watch.ts`, which `apps/infra/src/watch.test.ts` keeps equal to the stacks `apps/infra/src/app.ts` makes, so each deploy of a stack that a merge adds sets one of them off until `FidantWatch` is deployed from that merge.
- The deploy of a merge that changes `relayCapRoleName` sets "Fidant AWS box ports or relay cap role changed" off, since it deletes the role of the old name, and the watch counts the cap's port calls under the new name until `FidantWatch` is deployed from that merge.
- "Fidant AWS box access opened" counts `CreateInstancesFromSnapshot`, `CreateDiskFromSnapshot` and `CopySnapshot` too (`docs/decisions/0191-watch-snapshot-copies.md`), since the deploy of 2026-12-26. After each deploy, step 7 of 0087's runbook, run from the same checkout, must print 16 lines that each start with `ok`.
- "Fidant AWS Identity Center changed" exists since the same deploy, and "Checking the Identity Center alarm" below passed after it.
- An alarm emails only when its state changes, so a second matching call while it is in ALARM sends nothing, and 0087's Runbook says how to find the calls behind an alarm. Fidant's own deploys and releases set some alarms off, and 0087's Consequences list which.
- The patterns are in `apps/infra/src/watch.ts`, and the events each must match and miss in `apps/infra/src/watch-samples.ts`, which 0087's runbook also tests against the deployed filters.
- It joins the CDK app under the same two values as `FidantOrg`, CI never deploys it, and a maintainer deploys it by hand after the merge that changes it: `git fetch origin && [ "$(git rev-parse HEAD)" = "$(git rev-parse refs/remotes/origin/main)" ] && [ -z "$(git status --porcelain --untracked-files=no)" ] && pnpm --filter @fidant/infra cdk deploy FidantWatch --profile fidant-mgmt` deploys it only from a checkout of `main` at its tip with no changes (0087, Consequences), because that deploy runs `apps/infra`'s code and npm dependencies under the management account's sign-in, which reaches every account in the organization, as a `FidantOrg` deploy does (`fidant-org.md`). `FidantWatch` needs one more often: after each merge that adds a stack, a service to a member stack or a source to `usedServices`, or changes `relayCapRoleName`. Its first deploy needs trusted access for CloudTrail in Organizations, which step 1 of 0087's runbook turns on.
- A first deploy, such as after 0087's Rollback, adds 40 resources (16 metric filters, 16 alarms and 8 others) and 2 outputs (`LogGroupName` and `TopicArn`), so step 2 of 0087's runbook must print `42 [+]`. That count replaces the record's `36 [+]`, which counted 13 watches, from before #506 added two and FID-1002 one. Steps 7 and 10 of that runbook must print 16 lines, not 15.
- The topic emails budget-alert@fidant.se and an off-domain address subscribed to it by hand (not in the repo), because fidant.se's MX record is in `FidantDns`, which a deploy job can change; that subscription must be confirmed before the alarms count as working, and added again if the topic is ever replaced.

## Checking the Identity Center alarm

A maintainer runs this after the `FidantWatch` deploy that adds "Fidant AWS Identity Center changed", and again after a change to its pattern. An agent runs none of it. It passed on 2026-12-26. An output that differs from the one given stops it until a maintainer knows why.

Run the set-up of 0087's runbook and the last check of its step 3, which sets `g`, in one bash or zsh shell at the root of a checkout of `main`. Then:

```sh
f="Fidant AWS Identity Center changed"
p=$(aws logs describe-metric-filters --log-group-name "$g" --query "metricFilters[?filterName=='$f'].filterPattern | [0]" --output text --profile "$M" --region eu-north-1)
calls() {
  m=$(aws logs filter-log-events --log-group-name "$g" --start-time "$1" --filter-pattern "$2" --query 'events[].message' --output json --profile "$M" --region eu-north-1) &&
    printf '%s' "$m" | jq -r '.[] | fromjson | [.recipientAccountId, .awsRegion, .eventSource, .eventName, (.errorCode // "ok")] | @tsv' | mask | LC_ALL=C sort | uniq -c
}
old=$(( ($(date +%s) - 7776000) * 1000 ))
i=$(aws sso-admin list-instances --query 'Instances[].IdentityStoreId' --output text --profile "$M" --region eu-north-1)
printf '%s\n' "$p" | grep -c 'account-access'; printf '%s\n' "$i" | grep -cE '^[0-9a-f-]+$'
```

The last line must print `1` twice: the watch is deployed, and Identity Center's one instance is in eu-north-1. Step 7 of 0087's runbook tests the deployed pattern itself. `calls` prints each kind of call with its count, account, Region, source, name and error code, or `ok`.

1. **Its events reach the log group, and a sign-in doesn't match.**
   - `calls "$old" '{ ($.eventSource = "sso*") || ($.eventSource = "identity*") || ($.eventSource = "account-access*") }'` must print a line with `MGMT`, `eu-north-1`, `sso.amazonaws.com` and `CreateToken`: the sign-ins of the last 90 days, or since the trail started. No such line means that the trail doesn't get these events there, so the alarm can't work.
   - `calls "$old" "$p"` prints the changes of the same time. Each line must be a change that a maintainer knows of, and there may be none. A change that nobody knows of is followed up as a way in. A line that comes with every sign-in means that the alarm would go off every day: a pull request leaves that name out of the pattern.
   - Lines of the first list that are changes but not in the second have a name that the pattern misses: a pull request adds it.
2. **The API's calls set it off.** This makes a group with no user and no assignment, which gives nobody access, and deletes it:
   - `since=$(date -u +%Y-%m-%dT%H:%M:%SZ); s=$(( $(date +%s) * 1000 )); n=$(aws identitystore create-group --identity-store-id "$i" --display-name fidant-watch-probe --query GroupId --output text --profile "$M" --region eu-north-1) && aws identitystore delete-group --identity-store-id "$i" --group-id "$n" --profile "$M" --region eu-north-1 && echo deleted` must print `deleted`.
   - Within 20 minutes, `calls "$s" "$p"` must print `CreateGroup` and `DeleteGroup`, each with `MGMT`, `eu-north-1`, `identitystore.amazonaws.com` and `ok`.
   - Then `aws cloudwatch describe-alarm-history --alarm-name "$f" --history-item-type StateUpdate --start-date "$since" --query "length(AlarmHistoryItems[?contains(HistorySummary, 'to ALARM')])" --output text --profile "$M" --region eu-north-1` must print `1`, and both mailboxes must have the alarm's email.
3. **The console's calls set it off.** Once `aws cloudwatch describe-alarms --alarm-names "$f" --query 'MetricAlarms[0].StateValue' --output text --profile "$M" --region eu-north-1` prints `OK`, which took about 17 minutes after step 2 on 2026-12-26:
   - Run `s=$(( $(date +%s) * 1000 ))`. In the console of `fidant-mgmt`, in eu-north-1, open IAM Identity Center, Groups, and create the group `fidant-watch-probe` with no user. Then delete it.
   - Within 20 minutes, `calls "$s" "$p"` must print a line for the creation and one for the deletion. On 2026-12-26 it printed `CreateGroup` and `DeleteGroup` from `sso-directory.amazonaws.com`, and `DisassociateProfile` from `sso.amazonaws.com`. AWS's pages say that the first two can come from `identitystore.amazonaws.com` too. If it prints nothing, the first command of step 1 with `"$s"` in place of `"$old"` shows the names that the console used.
4. **Nothing is left.** `aws identitystore list-groups --identity-store-id "$i" --query 'Groups[].DisplayName' --output json --profile "$M" --region eu-north-1 | jq '[.[] | select(. == "fidant-watch-probe")] | length'` must print `0`.
5. **Everyone who has access is known.** A user or an assignment from before the deploy set nothing off, so look once at what exists:

   ```sh
   a=$(aws sso-admin list-instances --query 'Instances[0].InstanceArn' --output text --profile "$M" --region eu-north-1)
   aws identitystore list-users --identity-store-id "$i" --query 'Users[].[UserId,UserName]' --output text --profile "$M" --region eu-north-1 | while read -r id name; do
     printf '%s: ' "$name"
     aws sso-admin list-account-assignments-for-principal --instance-arn "$a" --principal-id "$id" --principal-type USER --query 'length(AccountAssignments)' --output json --profile "$M" --region eu-north-1 </dev/null || echo failed
   done; echo end
   ```

   It must print one line for each maintainer, with the number of assignments they have, those through a group included, then `end`, and no other user, not even with `0`. Follow up a user that neither of you knows as a way in. It doesn't list what account access manager gives (0193), which Fidant doesn't use.

A real change shows the console's name for an assignment, a permission set, a password reset or an MFA reset, which this doesn't try. Nor does it try account access manager and directory sync, whose sources are inferred (0193). After the next one, run `calls "$old" "$p"` and look for it.

When the alarm emails, `calls "$old" "$p"` shows what was called, and 0087's "Finding the calls behind an alarm" shows when and by whom. Ask the other maintainer. If neither of you made the change, treat the session that made it as stolen: end that user's sessions and disable the user first, because the session can repeat the change and an alarm already in ALARM emails nothing for it. Then undo the change, and run `calls` again.
