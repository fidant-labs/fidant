# Deploying FidantWatch

- `FidantWatch` (the management account, eu-north-1) holds the organization trail `fidant-watch`, which logs the read and write management events of the three accounts, in every Region, to its own bucket, which deletes each object 90 days after it was written, and to a CloudWatch Logs log group that keeps events 90 days. It also holds twenty-one metric filters on that log group, each with an alarm of the same name, "Fidant AWS ...", that emails the topic "Fidant AWS" (`docs/decisions/0087-detect-ways-back-in.md`). Member accounts can't change or stop the trail. Its first deploy is 0087's runbook.
- Fourteen alarms go off when a call that their patterns name is logged: a new stack, in `fidant-dns`, in `fidant-poc` or elsewhere, new code, a new box or a changed signaling service, an API, automation or CloudFormation hook, access to a box, a box's ports changed by anyone but the relay cost cap's role `relay-cap` (`relayCapRoleName` in `apps/infra/src/config.ts`) or an IAM write to that role, data or logs shared out of an account, a changed DNS record, DNSSEC signing, CloudFront distribution or web ACL, a certificate requested or exported, a change to the signaling load balancer's listener or rules or a VPC peering or route, a changed IAM identity, a change in IAM Identity Center or in IAM's account access manager (`docs/decisions/0193-watch-identity-center.md`), a changed trail, or a write outside eu-north-1 and us-east-1.
- The fifteenth, "Fidant AWS write to an unused service", goes off at a write in `fidant-dns` or `fidant-poc` to a service outside `usedServices` in `apps/infra/src/watch.ts`, which `apps/infra/src/watch.test.ts` keeps equal to the services the member stacks use, so a pull request that adds one to a stack adds it to a group in `serviceWatches` there, from which `usedServices` is made, and the watch counts every write to that service from the deploy of its merge until `FidantWatch` is deployed from that merge. While that, or another write it counts, such as the console's or AWS's own writes in an unused service, a maintainer's own work there, or a used service's writes logged under a source not in `usedServices` (`apps/infra/AGENTS.md`), keeps it in ALARM, only 0087's "Finding the calls behind an alarm" shows new writes.
- Five more, "Fidant AWS write to a site service", "... a compute service", "... a data service", "... an alarm, log or mail service" and "... IAM", go off at any write in the three accounts to a service in `usedServices`, whatever the call is named (`docs/decisions/0195-count-writes-to-used-services.md`). They leave out a few routine calls and three events that AWS makes itself (`docs/decisions/0217-leave-out-what-aws-does-itself.md`). The site, compute and data ones also leave out what four roles in `fidant-poc` do, by the role's full ARN: `fidant-release` (`releaseRoleName` in `apps/infra/src/config.ts`), `relay-cap`, `AWSServiceRoleForECS` and `AWSServiceRoleForElasticLoadBalancing`. A role of the same name in another account, or with a path, counts. No release should set them off. An infra deploy that changes a resource does, and so does a maintainer's own change. A call that another watch names sets off both alarms.
- The last, "Fidant AWS trail silent", goes off when the trail logs nothing for 3 hours. The only events known to keep it quiet are the relay cost cap's calls every 5 minutes, so the cap isn't removed or slowed before another steady source is shown.
- The watches don't see what those four roles do in the services of the site, compute and data alarms, unless another watch names the call, reads other than the few that a watch names, data events such as S3 object writes, which the trail doesn't log, a way made before the trail logged, or what is done inside the relay box (0195, "Not seen"; 0087, Consequences).
- The new stack watches know each account's stacks by name and Region, from `ownStacks` in `apps/infra/src/watch.ts`, which `apps/infra/src/watch.test.ts` keeps equal to the stacks `apps/infra/src/app.ts` makes, so each deploy of a stack that a merge adds sets one of them off until `FidantWatch` is deployed from that merge.
- The deploy of a merge that changes `relayCapRoleName` sets "Fidant AWS box ports or relay cap role changed" off, since it deletes the role of the old name, and that watch and "Fidant AWS write to a compute service" count the cap's calls under the new name until `FidantWatch` is deployed from that merge.
- "Fidant AWS box access opened" counts `CreateInstancesFromSnapshot`, `CreateDiskFromSnapshot` and `CopySnapshot` too (`docs/decisions/0191-watch-snapshot-copies.md`), since the deploy of 2026-12-26. After each deploy, step 7 of 0087's runbook, run from the same checkout, must print 21 lines that each start with `ok`.
- "Fidant AWS Identity Center changed" exists since the same deploy, and "Checking the Identity Center alarm" below passed after it.
- The deploy of a merge that changes `releaseRoleName` makes each release set three of the five service alarms off until `FidantWatch` is deployed from that merge.
- The five service alarms exist only from a `FidantWatch` deploy after FID-711's merge. Run "Checking the service watches" below, whose first step comes before that deploy.
- An alarm emails only when its state changes, so a second matching call while it is in ALARM sends nothing, and 0087's Runbook says how to find the calls behind an alarm. Fidant's own deploys and releases set some alarms off, and 0087's and 0195's Consequences list which.
- The patterns are in `apps/infra/src/watch.ts`, and the events each must match and miss in `apps/infra/src/watch-samples.ts`, which 0087's runbook also tests against the deployed filters.
- It joins the CDK app under the same two values as `FidantOrg`, CI never deploys it, and a maintainer deploys it by hand after the merge that changes it: `git fetch origin && [ "$(git rev-parse HEAD)" = "$(git rev-parse refs/remotes/origin/main)" ] && [ -z "$(git status --porcelain --untracked-files=no)" ] && pnpm --filter @fidant/infra cdk deploy FidantWatch --profile fidant-mgmt` deploys it only from a checkout of `main` at its tip with no changes (0087, Consequences), because that deploy runs `apps/infra`'s code and npm dependencies under the management account's sign-in, which reaches every account in the organization, as a `FidantOrg` deploy does (`fidant-org.md`). `FidantWatch` needs one more often: after each merge that adds a stack, a service to a member stack or a source to a group in `serviceWatches`, or changes `relayCapRoleName` or `releaseRoleName`. Its first deploy needs trusted access for CloudTrail in Organizations, which step 1 of 0087's runbook turns on.
- A first deploy, such as after 0087's Rollback, adds 50 resources (21 metric filters, 21 alarms and 8 others) and 2 outputs (`LogGroupName` and `TopicArn`), so step 2 of 0087's runbook must print `52 [+]`. That count replaces the record's `36 [+]`, which counted 13 watches, from before #506 added two, FID-1002 one and FID-711 five. Steps 7 and 10 of that runbook must print 21 lines, not 15.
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

## Checking the service watches

A maintainer runs this around the `FidantWatch` deploy that adds the five service alarms (0195), and again around a change to their patterns. An agent runs none of it. It passed on 2026-12-27. An output that differs from the one given stops it until a maintainer knows why.

Run the set-up of 0087's runbook and the last check of its step 3, which sets `g`, in one bash or zsh shell at the root of a checkout of `main` at its tip. Then define the check. It takes the five patterns from the checkout, not from AWS, and prints what each one matches in the trail's log group since a time. A sixth list, `without readOnly`, is of the events that none of the five can count, because they carry no `readOnly`:

```sh
services() {
  DNS="$dns" POC="$poc" node --input-type=module -e 'const { usedServices, watches } = await import("./apps/infra/src/watch.ts"); const five = watches([process.env.DNS, process.env.POC]).filter((w) => w.metric !== "WriteToUnusedService" && w.metric.startsWith("WriteTo")); const used = usedServices.map((s) => `($.eventSource = "${s}.*")`).join(" || "); for (const w of [...five, { name: "without readOnly", pattern: `{ ($.readOnly NOT EXISTS) && (${used}) }` }]) console.log(JSON.stringify(w))' |
    while IFS= read -r w; do
      printf '== %s\n' "$(printf '%s' "$w" | jq -r .name)"
      m=$(aws logs filter-log-events --log-group-name "$g" --start-time "$1" --filter-pattern "$(printf '%s' "$w" | jq -r .pattern)" --query 'events[].message' --output json --profile "$M" --region eu-north-1 </dev/null) || { echo failed; continue; }
      printf '%s' "$m" | jq -r '.[] | fromjson | [.eventTime[:'"$2"'], .recipientAccountId, .awsRegion, .eventSource, .eventName, (.userIdentity.sessionContext.sessionIssuer.arn // .userIdentity.invokedBy // .userIdentity.type), (.errorCode // "ok")] | @tsv' | mask | LC_ALL=C sort | uniq -c
    done
  echo end
}
```

1. **Before the deploy: what the alarms would have done.** `services $(( ($(date +%s) - 1209600) * 1000 )) 10` reads the last 14 days. It must print six lines that start with `==`, no `failed`, and `end`. Under each of the first five names it prints the calls that would have set the alarm off, with their count, day, account, Region, source, name, caller and error code. The caller is the ARN of the role that issued the session, where there is one.
   - Each line must be an infra deploy, a hand deploy or a maintainer's work of that day. Follow up a line that nobody can explain as a way in, most of all one on a day without a deploy or hand work. Never leave such a line out of a pattern.
   - **A line whose caller is `arn:aws:iam::POC:role/fidant-release` or `arn:aws:iam::POC:role/relay-cap`.** Under the alarm, log and mail name or the IAM name, it is a way in: neither role has a right to such a write, so its session is stolen or someone gave it more rights. The one exception is `CreateLogGroup` by `relay-cap`, a right that Lambda's logging policy gives it. Under the first three names, the pattern should have left the line out, so AWS reads the pattern in another way than our tests. Don't deploy: a pull request corrects the pattern first.
   - **A line whose caller has one of the four roles' names, but in another account or with another path.** Follow it up as a way in: someone made a role that looks like ours. Only when every release or every run of the relay cost cap shows up this way does AWS log the ARN in another form than 0195 says. Then don't deploy: a pull request corrects the ARN first.
   - **A line whose caller is an AWS service, `AWSService` or a role under `aws-service-role/`.** The alarm would go off by itself. Don't deploy. A pull request leaves that call or that caller out first, and only once its cause is known. Until then, follow the line up as a way in.
   - **`without readOnly`** may print nothing. A write there is one that the five miss, so follow up one that nobody can explain as a way in: no alarm came for it, unless another watch names the call. The patterns leave these events uncounted on purpose (0217).
   - The fields that `UpdateService` is logged with, over 90 days, must be as "Fidant AWS code or box created" expects:

     ```sh
     m=$(aws logs filter-log-events --log-group-name "$g" --start-time $(( ($(date +%s) - 7776000) * 1000 )) --filter-pattern '{ $.eventName = "UpdateService" }' --query 'events[].message' --output json --profile "$M" --region eu-north-1) && printf '%s' "$m" | jq -r '.[] | fromjson | [.eventTime[:16], (.userIdentity.sessionContext.sessionIssuer.arn // .userIdentity.invokedBy // .userIdentity.type), ([.requestParameters // {} | paths(. == [] or . == {} or (type | . != "object" and . != "array")) as $p | ($p | map(tostring) | join(".")) + (getpath($p) | if . == [] or . == {} then "=" + tojson else "" end)] | sort | join(","))] | @tsv' | mask
     ```

     It must print a line for each release that restarted signaling, with `arn:aws:iam::POC:role/fidant-release` and `cluster,dryrun,forceNewDeployment,service`. The release sends no `dryrun`: AWS adds it to every line (0217). The last column names each field that the call is logged with, also one that is `0` or `false`, and shows an empty list as `<field>=[]`.
     - **A `fidant-release` line with any other field, or at a time when no release restarted signaling, is a way in**, even if it is the only one: a release's line has those four fields and nothing else. Follow it up. `desiredCount`, `taskDefinition`, a field of `networkConfiguration` or one of `loadBalancers` stops the service or moves it to other code, another network or another target group. `loadBalancers=[]` takes it out of its target group, which no alarm counts (0195, "Not seen"). `gh run list --repo fidant-labs/fidant --workflow release.yml --created "<day before>..<day>" --limit 1000 --json databaseId,attempt,createdAt,startedAt,updatedAt --jq '.[] | [.databaseId, .attempt, .createdAt, .startedAt, .updatedAt] | @tsv'` lists the release runs created around a line's day: its ID, its latest attempt, and when the run was created and that attempt began and ended. A re-run keeps the run's creation time, so look further back before you call a line unmatched, and read a run with more than one attempt attempt by attempt. The times are in UTC, as the line's is. An attempt sends the call at most once, after it moved `live`. Its log then says `live names sha256:..., and the service runs it`, or shows an error of the new deployment, such as `the new task failed its health check`. A line in the time of an attempt whose log shows neither, or a second line for one attempt, is a way in.
     - **Only when every release's line has the same extra field** is it how AWS logs a release. If the pattern reads that field, "Fidant AWS code or box created" would go off at each release: don't deploy, and a pull request changes the pattern first.
     - **A line with another caller**, such as an infra deploy's, shows how AWS spells the four fields that the pattern reads: `desiredCount`, `taskDefinition`, `networkConfiguration.awsvpcConfiguration.subnets.0` and `loadBalancers.0.targetGroupArn`. Another spelling means that the pattern misses them, and a pull request corrects it. If no such line comes, the spelling is unconfirmed, and the next infra deploy that changes the service shows it.
2. **Deploy** with the command above. `pnpm --filter @fidant/infra cdk diff FidantWatch --profile "$M" 2>&1 | mask | grep -E '^\[[-+~]\]' | cut -c1-3 | LC_ALL=C sort | uniq -c | awk '{ print $1, $2 }'` must first print `10 [+]` and `1 [~]`: five metric filters and five alarms, and the changed filter of "Fidant AWS code or box created". A higher count is a change from another merge that isn't deployed yet: `12 [+]` while "Fidant AWS Identity Center changed" (FID-1002) isn't, and `2 [~]` while the snapshot calls of "Fidant AWS box access opened" (FID-960) aren't. This deploy brings them too, so run "Checking the Identity Center alarm" after it as well. Any other count stops you until you know the merge behind it.
3. **The deployed patterns.** Steps 7 and 10 of 0087's runbook, from the same checkout, must print 21 lines each, as those steps say.
4. **A write sets each one off.** These five calls name things that don't exist, so each fails and changes nothing:

   ```sh
   since=$(date -u +%Y-%m-%dT%H:%M:%SZ); s=$(( $(date +%s) * 1000 ))
   {
     aws acm add-tags-to-certificate --certificate-arn "arn:aws:acm:eu-north-1:${poc}:certificate/00000000-0000-4000-8000-000000000000" --tags Key=fidant-watch-probe --profile fidant-poc --region eu-north-1
     aws ecs delete-cluster --cluster fidant-watch-probe --profile fidant-poc --region eu-north-1
     aws secretsmanager cancel-rotate-secret --secret-id fidant-watch-probe --profile fidant-poc --region eu-north-1
     aws events disable-rule --name fidant-watch-probe --profile fidant-poc --region eu-north-1
     aws iam delete-role --role-name fidant-watch-probe --profile fidant-poc
   } 2>&1 | grep -c 'An error occurred'
   ```

   - It must print `5`.
   - The site alarm's call goes to ACM, not Route 53: on 2026-12-27 the log group had the other four calls, but a refused `DeleteHealthCheck` was in neither it nor `fidant-poc`'s event history in us-east-1 after 21 minutes. Route 53's changes that go through are logged, such as `ChangeResourceRecordSets` on 2026-12-11.
   - Within 20 minutes, `services "$s" 16` must print, under the first five names in turn, `AddTagsToCertificate`, `DeleteCluster`, `CancelRotateSecret`, `DisableRule` and `DeleteRole`, each with `POC` and an error code. The site and compute alarms are first and second, the data, mail and IAM ones follow.
   - Then `for a in "a site service" "a compute service" "a data service" "an alarm, log or mail service" IAM; do aws cloudwatch describe-alarm-history --alarm-name "Fidant AWS write to $a" --history-item-type StateUpdate --start-date "$since" --query "length(AlarmHistoryItems[?contains(HistorySummary, 'to ALARM')])" --output text --profile "$M" --region eu-north-1; done` must print `1` five times, and both mailboxes must have the five emails. An alarm that was in ALARM already prints `0`: wait until it is `OK` and run this step again.
5. **A release sets none off.** After the first release that restarts signaling, at least 30 minutes after it ended, `services` with its start in milliseconds and `16` must print no line from the time of the release under the first five names, unless a maintainer's work or an infra deploy ran then too. Step 12 of 0087's runbook shows how to find the restart.

When one of the five emails, `services $(( ($(date +%s) - 86400) * 1000 )) 16` shows the calls behind it. If no deploy and neither maintainer made them, follow them up as a way in. A known role's name explains nothing by itself: read such a line as step 1 says. When "Fidant AWS code or box created" goes off at an `UpdateService` by `fidant-release`, follow that up too, because no release sends what that watch counts (0195).
