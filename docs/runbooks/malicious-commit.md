# AWS sessions and the server's secrets after a bad commit

Follow these steps after any merge to `main` that no maintainer can explain, however it got in: a leaked key of the App `fidant-agent` (`agent-app.md`), an approval given in error or an admin's bypass. `agent-app.md` stops GitHub and `malicious-release.md` takes the pages down. Neither ends the AWS sessions that the bad merge's runs could take, nor replaces the four secrets the server holds, and both outlast the revert. `docs/decisions/0155-end-sessions-after-a-bad-commit.md` weighs the ways to do it. No step has run against AWS yet.

Steps 0 to 3 run at once, before the revert. Step 4 waits for the revert's release and deploy, and step 5 for the last check of step 2, 12 hours 15 minutes after the cut-off. Run every command in your own terminal, not in a Claude Code session, in one bash or zsh shell at the root of a clone of the repository.

## What a bad commit can reach

| Role                                                                                                                        | Account         | How a bad commit gets a session                                                                                                  | Longest session                                |
| --------------------------------------------------------------------------------------------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `fidant-ci-deploy`                                                                                                          | both            | Any job on `main` in the environment `production`: a bad workflow file, or bad code that a job of `deploy-infra.yml` runs        | 1 hour, and a job makes new ones while it runs |
| `fidant-release`                                                                                                            | `fidant-poc`    | Only a job of `release-jobs.yml` on `main` in the environment `app`, so only a bad `release-jobs.yml`                            | 2 hours                                        |
| `cdk-hnb659fds-deploy-role-<account>-<region>` and `cdk-hnb659fds-file-publishing-role-<account>-<region>`, in both Regions | both, four each | Chained from `fidant-ci-deploy`                                                                                                  | 1 hour                                         |
| `cdk-hnb659fds-cfn-exec-role-<account>-<region>`                                                                            | both            | CloudFormation holds it for each stack operation a deploy role starts, and a bad operation goes on after the deploy session ends | Not known                                      |

- Steps 1 and 2 cover the first three rows: eleven roles, five in `fidant-dns` and six in `fidant-poc`. Step 3 covers the fourth.
- Left out, for the reasons 0155 gives: the other bootstrap roles and `FidantCi`'s own, `cdk-fidantci-*`, which no session above may assume; `OrganizationAccountAccessRole` and the maintainers' IAM Identity Center roles, which no workflow reaches; the stacks' own roles, which a bad commit reaches only through code that "Fidant AWS code or box created" counts (step 3); service-linked roles, whose sessions IAM can't revoke.
- Code in the signaling task gets no AWS rights, since its task role holds nothing. It gets the server's secrets (step 4).

## Steps

0. Stop new sessions, and set up.
   - When a key of the App may be the cause, steps 1 and 2 of "If a key leaks" in `agent-app.md` suspend the App and turn Actions off. Otherwise, when a bad merge changed a file under `.github/`, turn Actions off and stop the runs as that runbook's step 2 says, and revoke the credentials of the environments `promote` and `tap` as its step 5 says (its step 7 turns Actions on again with the revert, and its step 9 replaces them). Otherwise, force-cancel each unfinished `deploy-infra.yml` run of a bad merge, and merge nothing to `main` but the revert: `gh run list --repo fidant-labs/fidant --workflow deploy-infra.yml --commit <sha> --json databaseId,status --jq '.[] | select(.status != "completed") | .databaseId'` prints their IDs, and `gh api -X POST repos/fidant-labs/fidant/actions/runs/<id>/force-cancel` cancels one. Either way, the list of unfinished runs in step 2 of `agent-app.md` must then show no unexplained run.
   - Check out the commit before the first bad merge, and read this file there: `git fetch origin && git switch --detach "<first bad merge>^1"`. A bad merge can change this runbook and the code its commands run. Until the revert has merged, nobody runs code from a checkout that holds a bad merge, through `pnpm install`, `cdk`, a git hook, a runbook script or a Claude Code session: it runs with the sign-in of whoever runs it (0060, Consequences).
   - Run the set-up of 0087's Runbook (`docs/decisions/0087-detect-ways-back-in.md`), which signs in and whose last line must print `3 1 `, then the `g=` line in its step 3, which must print `set`. The steps below use `M`, `g` and `mask`. A new shell needs both again.
   - `from=$(gh api --paginate 'repos/fidant-labs/fidant/activity?ref=refs/heads/main&per_page=100' --jq '.[] | select(.after == "<first bad merge>") | .timestamp' | jq -Rr fromdateiso8601 | sort -n | head -n 1) && echo "$from"`, with the first bad merge's full sha, must print one number: when that merge reached `main`, as GitHub recorded it, in Unix time. Write it down.

1. Revoke. Run the first line once and write down both values it prints: `ts`, the cut-off in Unix time, 10 minutes from now, and `cutoff`, the same time as IAM reads it.

   ```sh
   ts=$(( $(date +%s) + 600 )) && cutoff=$(jq -nr --argjson s "$ts" '$s | todate') && echo "$ts $cutoff"
   revoke() { aws iam put-role-policy --role-name "$2" --policy-name AWSRevokeOlderSessions --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Deny\",\"Action\":[\"*\"],\"Resource\":[\"*\"],\"Condition\":{\"DateLessThan\":{\"aws:TokenIssueTime\":\"$3\"}}}]}" --profile "$1" && [ "$(aws iam get-role-policy --role-name "$2" --policy-name AWSRevokeOlderSessions --query 'PolicyDocument.Statement[0].Condition.DateLessThan."aws:TokenIssueTime"' --output text --profile "$1")" = "$3" ] && echo "revoked $1 $2"; }
   for P in fidant-dns fidant-poc; do for r in $(aws iam list-roles --query "Roles[?RoleName=='fidant-ci-deploy' || RoleName=='fidant-release' || starts_with(RoleName, 'cdk-hnb659fds-deploy-role-') || starts_with(RoleName, 'cdk-hnb659fds-file-publishing-role-')].RoleName" --output text --profile "$P"); do revoke "$P" "$r" "$cutoff"; done; done 2>&1 | mask
   ```

   - The `for` line must print these 11 lines, in any order, and nothing else. Each comes only once `get-role-policy` reads the cut-off back.

     ```
     revoked fidant-dns fidant-ci-deploy
     revoked fidant-dns cdk-hnb659fds-deploy-role-DNS-eu-north-1
     revoked fidant-dns cdk-hnb659fds-deploy-role-DNS-us-east-1
     revoked fidant-dns cdk-hnb659fds-file-publishing-role-DNS-eu-north-1
     revoked fidant-dns cdk-hnb659fds-file-publishing-role-DNS-us-east-1
     revoked fidant-poc fidant-ci-deploy
     revoked fidant-poc fidant-release
     revoked fidant-poc cdk-hnb659fds-deploy-role-POC-eu-north-1
     revoked fidant-poc cdk-hnb659fds-deploy-role-POC-us-east-1
     revoked fidant-poc cdk-hnb659fds-file-publishing-role-POC-eu-north-1
     revoked fidant-poc cdk-hnb659fds-file-publishing-role-POC-us-east-1
     ```

   - `revoke` puts on a role the inline policy `AWSRevokeOlderSessions` that the IAM console's "Revoke active sessions" puts: it denies everything to every session of the role issued before the cut-off, and later sessions work. One cut-off for all eleven makes the order of the puts irrelevant, and the 10 minutes cover IAM's propagation and a GitHub token made just before the last bad job stopped (0155). No session of these roles may change the policy: `fidant-ci-deploy` and `fidant-release` have no IAM write, and S5 of `fidant-deploy-boundary` keeps the bounded roles off every `cdk-*` and `fidant-*` role (`apps/infra/src/ci.ts`).
   - When it prints fewer lines before the cut-off, run the `for` line again: it keeps `cutoff`. After the cut-off, run all of step 1 again, and use the new `ts` from then on.
   - An `AccessDenied` that names a service control policy means the organization refuses your sign-in. Stop: no step here works until a maintainer changes that policy from the management account, whose sign-in can detach any service control policy (0091).
   - No alarm fires: no watch names `PutRolePolicy` except on `relay-cap` (0087).
   - Start no run before the cut-off, because the revoke covers its sessions too. A run that holds a session at the cut-off fails from then on, and is re-run only as `AGENTS.md` (Merging) allows. Step 5 removes the policies.

2. Check, three times: 15 minutes, 2 hours 15 minutes and 12 hours 15 minutes after the cut-off. In a new shell, run step 0's set-up again and set `ts` to the number step 1 printed. Each run must print `ended, 11 revokes logged`.

   ```sh
   p='{ ($.userIdentity.sessionContext.sessionIssuer.userName = "fidant-ci-deploy") || ($.userIdentity.sessionContext.sessionIssuer.userName = "fidant-release") || ($.userIdentity.sessionContext.sessionIssuer.userName = "cdk-hnb659fds-deploy-role-*") || ($.userIdentity.sessionContext.sessionIssuer.userName = "cdk-hnb659fds-file-publishing-role-*") || ($.requestParameters.policyName = "AWSRevokeOlderSessions") }'
   m=$(aws logs filter-log-events --log-group-name "$g" --start-time $(( (ts - 600) * 1000 )) --filter-pattern "$p" --query 'events[].message' --output json --profile "$M" --region eu-north-1) && printf '%s' "$m" | jq -r --argjson ts "$ts" 'def n: . // "" | gsub("[-:]|\\.[0-9]+"; ""); ($ts | todate | n) as $c | [.[] | fromjson] | ([.[] | select(.eventName == "PutRolePolicy" and .errorCode == null and .requestParameters.policyName == "AWSRevokeOlderSessions" and (.eventTime | n) < $c) | [.recipientAccountId, .requestParameters.roleName]] | unique | length) as $k | [.[] | select((.userIdentity.sessionContext.sessionIssuer.userName // "AWSReservedSSO_" | startswith("AWSReservedSSO_") | not) and .errorCode == null and .eventName != "GetCallerIdentity" and (.eventTime | n) >= $c and (.userIdentity.sessionContext.attributes.creationDate | n | (test("^[0-9]{8}T[0-9]{6}Z$") | not) or . < $c))] | if length == 0 then "ended, \($k) revokes logged" else (.[] | [.eventTime, .recipientAccountId, .awsRegion, .eventSource, .eventName, .userIdentity.sessionContext.sessionIssuer.userName, .userIdentity.sessionContext.attributes.creationDate] | @tsv), "not ended, \($k) revokes logged" end' | mask
   ```

   - It reads the organization trail from 10 minutes before the cut-off. `ended` means that no session of the eleven roles issued before the cut-off made a call after it that succeeded, other than `GetCallerIdentity`, which works under any deny. The number counts the roles whose `PutRolePolicy` of `AWSRevokeOlderSessions` the trail logged before the cut-off.
   - Otherwise it lists each such call: its time, account, Region, source, name, role and when its session was issued, then `not ended, <n> revokes logged`. A listed call is a finding of step 3, and the revoke didn't hold for it: run step 1 again. Fewer than 11 revokes at 15 minutes can be the trail's delay, about 5 minutes on average and not guaranteed (`apps/infra/AGENTS.md`): run the check again a few minutes later.
   - CloudTrail writes when a session was issued both with and without `-` and `:` (0155). The check compares both forms, and takes a time it can't read as before the cut-off.
   - The second run covers a whole `fidant-release` session, and a console session made from one, which ends before the role's maximum. The third covers a console session made after the cut-off from an older session, which no trial has shown the revoke to refuse (0155).

3. Read what the sessions did, and remove the ways back in.
   - Every sign-in from a GitHub job, and every write by the two GitHub roles and the default bootstrap's roles, the `cfn-exec` roles included, since `from`:

     ```sh
     p='{ ($.eventName = "AssumeRoleWithWebIdentity") || ($.userIdentity.sessionContext.sessionIssuer.userName = "fidant-ci-deploy") || ($.userIdentity.sessionContext.sessionIssuer.userName = "fidant-release") || ($.userIdentity.sessionContext.sessionIssuer.userName = "cdk-hnb659fds-*") }'
     m=$(aws logs filter-log-events --log-group-name "$g" --start-time $(( from * 1000 )) --filter-pattern "$p" --query 'events[].message' --output json --profile "$M" --region eu-north-1) && printf '%s' "$m" | jq -r '.[] | fromjson | select(.readOnly != true or .eventName == "AssumeRoleWithWebIdentity") | [.eventTime, .recipientAccountId, .awsRegion, .eventSource, .eventName, (.userIdentity.sessionContext.sessionIssuer.userName // (.requestParameters.roleArn // "" | sub(".*:role/"; ""))), (.userIdentity.sessionContext.attributes.creationDate // "-"), (.sourceIPAddress // "-"), (.errorCode // "ok")] | @tsv' | mask
     ```

     It prints one line per call: its time, account, Region, source, name, role, when its session was issued (`-` for a sign-in), source address and error code, or `ok`. Every line must belong to a run of an explained commit, and any other line is a finding. `gh run list --repo fidant-labs/fidant --created ">=$(jq -nr --argjson s "$from" '$s | strftime("%Y-%m-%d")')" --limit 1000 --json createdAt,updatedAt,workflowName,headSha,conclusion --jq '.[] | [.createdAt, .updatedAt, .workflowName, .headSha, .conclusion] | @tsv'` lists the runs with their times and commits. A sign-in after the cut-off that no explained run made is a finding too: it would show that a job's token outlived the job (0155).

   - The ways back in: for each alarm that `aws cloudwatch describe-alarms --alarm-name-prefix "Fidant AWS " --query 'MetricAlarms[].AlarmName' --output text --profile "$M" --region eu-north-1 | tr '\t' '\n'` lists, except "Fidant AWS trail silent", run "Finding the calls behind an alarm" in 0087 with `f` set to its name and `$(( from * 1000 ))` as the value of `--start-time`. Read these lists, not the emails: an alarm emails only when its state changes. A maintainer must be able to explain every line, and any other line is a finding.
   - Undo each finding at once.
     - A role that a bad session made or changed: make a new cut-off as step 1's first line does, as `ts2` and `cutoff2`, and revoke the role with `revoke <profile> <role> "$cutoff2"`, then delete the role or set it back. Check it with step 2's block at the same three times after its cut-off: run `ts=$ts2` first, and put its name in place of the four names in `p`. It must print `ended, <n> revokes logged`, with `<n>` the number of roles revoked with that cut-off. Set `ts` back to step 1's number for step 2's own runs, and add the role's name to the first list's pattern.
     - A write by a `cfn-exec` role that belongs to a stack operation no explained commit started: stop the operation, and treat what it made as findings. An update in progress: `aws cloudformation cancel-update-stack --stack-name <stack> --profile <profile> --region <region>` rolls it back, and then `aws cloudformation describe-stacks --stack-name <stack> --query 'Stacks[0].StackStatus' --output text --profile <profile> --region <region>` must print `UPDATE_ROLLBACK_COMPLETE`. Run it again while it prints `UPDATE_ROLLBACK_IN_PROGRESS`. `UPDATE_ROLLBACK_FAILED` is continued with `aws cloudformation continue-update-rollback` and the same options. A new stack: once its create has ended, `aws cloudformation delete-stack --stack-name <stack> --profile <profile> --region <region> && aws cloudformation wait stack-delete-complete --stack-name <stack> --profile <profile> --region <region> && echo deleted` must print `deleted`.
     - After such an operation, revoke the `cfn-exec` roles, once no stack in their account is mid-operation: an operation's rollback runs as that role, and fails without it (0155). Run the first line once, and the `for` line until it has printed all four lines, `revoked fidant-dns cdk-hnb659fds-cfn-exec-role-DNS-eu-north-1`, the same with `us-east-1`, and both again for `fidant-poc` with `POC`. It prints nothing for an account with a stack mid-operation. Check them as for a role above, with `cdk-hnb659fds-cfn-exec-role-*` in `p`.

       ```sh
       ts2=$(( $(date +%s) + 600 )) && cutoff2=$(jq -nr --argjson s "$ts2" '$s | todate') && echo "$ts2 $cutoff2"
       for P in fidant-dns fidant-poc; do a=$(aws cloudformation list-stacks --query "StackSummaries[?ends_with(StackStatus, '_IN_PROGRESS')].StackName" --output text --profile "$P" --region eu-north-1) && b=$(aws cloudformation list-stacks --query "StackSummaries[?ends_with(StackStatus, '_IN_PROGRESS')].StackName" --output text --profile "$P" --region us-east-1) && [ -z "$a$b" ] && for r in $(aws iam list-roles --query "Roles[?starts_with(RoleName, 'cdk-hnb659fds-cfn-exec-role-')].RoleName" --output text --profile "$P"); do revoke "$P" "$r" "$cutoff2"; done; done 2>&1 | mask
       ```

     - Access to the relay box that no maintainer explains: replace the box at once, step 1 of "The secret and rotation" in `docs/decisions/0139-relay-proves-its-name.md` (`relay-box.md`), and replace all four secrets in step 4.
   - The trail logs management calls only. It misses data events, such as a read or write of an S3 object or a Lambda invocation, anything inside the relay box, and a way in made before it logged (0087, Consequences). When "Fidant AWS trail changed" lists a call, read Event history in each account and Region as well (0087, "Finding the calls behind an alarm").

4. Replace the server's secrets, all four or none.
   - When: with the full shas of every bad merge, `git fetch origin && for c in <sha> <sha>; do git diff --name-only "$c^1" "$c" -- apps/server packages/protocol package.json pnpm-lock.yaml pnpm-workspace.yaml .node-version apps/infra .github ':(exclude,glob)apps/infra/**/*.md'; done` prints the paths a bad merge changed that reach them: the image's inputs (`IMAGE_INPUTS` in `.github/workflows/release-jobs.yml`), what `deploy-infra.yml` deploys from, and the workflows, which can reach the two GitHub roles. Replace all four when it prints any path, and when anyone ran code from a checkout that held a bad merge on a machine signed in to AWS (step 0). A change to `IMAGE_INPUTS` or to `deploy-infra.yml`'s paths changes this list.
   - Only after step 2 has printed `ended` at 15 minutes and at 2 hours 15 minutes, step 3 has left no finding, and the revert is released and deployed: step 2 of `malicious-release.md` prints `reverted` and its release run's `success`, and the infra check in step 7 of `agent-app.md` prints `deployed`. Until then, a session or a bad release can read what you place. Run the rest from a checkout of `main` that holds the revert.
   - First, Secrets Manager must hold these four and no other secret, in both accounts and both Regions:

     ```sh
     for P in fidant-dns fidant-poc; do for R in eu-north-1 us-east-1; do aws secretsmanager list-secrets --query 'SecretList[].Name' --output json --profile "$P" --region "$R" | jq -r --arg w "$P $R" '.[] | "\($w) \(.)"'; done; done 2>&1 | sed -E 's/ (RelayMaster|SlackSigningSecret|SlackTargetKey|SlackClientSecret)[^ ]*$/ \1/' | mask | LC_ALL=C sort
     ```

     It must print exactly these four lines. Any other line is a secret this runbook doesn't cover: find what made it first.

     ```
     fidant-poc eu-north-1 RelayMaster
     fidant-poc eu-north-1 SlackClientSecret
     fidant-poc eu-north-1 SlackSigningSecret
     fidant-poc eu-north-1 SlackTargetKey
     ```

   - Slack's three, placed as the Runbook of `docs/decisions/0032-slack-and-mattermost-commands.md` says:
     - In the Slack app's settings, under App Credentials in Basic Information, regenerate the signing secret, then the client secret, and revoke the previous client secret at once: Slack keeps it valid for 24 hours unless it is revoked (0155). Slack's page says nothing of the previous signing secret. Until the task restarts below, `/fidant` fails.
     - 0032's step 1 must print the secret's name, which holds `SlackSigningSecret`, step 2 `Public key: ` and 43 characters, and the first command of step 5 the name that holds `SlackClientSecret`. Skip 0032's step 3: the relay master's deploy below starts a new task, which reads all four.
   - The relay master: run step 1 of the runbook in `docs/decisions/0038-leaked-relay-secret.md` on the relay box, which must print `saved`. Cut a branch from `refs/remotes/origin/main`, raise `relayMasterGeneration` in `apps/infra/src/config.ts`, and put step 2's public key in place of the old one in `SLACK_TARGET_KEYS` (`apps/web/src/lib/slack-keys.ts`), not beside it as 0032 says, because the old key may have leaked. Deploy `FidantSignal` from that branch with the freeze and the command of "New secrets for every relay" in "0015's runbooks without a shell" in `docs/decisions/0023-hosting-off-the-box.md`, or of "A leaked relay key" there when step 3 replaced the relay box, each read with 0139's row for it. Then open the pull request. Once `cdk deploy` has ended and the relay status below shows the relay up, 0038's step 3 must print `restarted`, and its step 4, about 10 minutes later, `clean`.
   - Then:
     - `curl -s https://sto.signal.fidant.se/relay-status; echo` must print `[{"id":"sto","up":true}]` within about 150 seconds of the new task's start (0023).
     - 0032's step 4 check must print `401`, and its step 5 check `302 https://fidant.se/slack/not-installed`.
     - In Slack, `/fidant` must answer, and "Add to Slack" on `/slack`, then Allow, must land on `/slack/installed`. Only these show that the new secrets match the app's.
     - Once the pull request has merged, the promote check in `AGENTS.md` (Releasing) must print `promoted` for its merge. Then a page that `/fidant` opens in a channel must offer "Post in #channel", which it does only for a target that a key in `SLACK_TARGET_KEYS` verifies. Until then it offers copying only.

5. Lift the policies, once step 2 has printed `ended` 12 hours 15 minutes after every cut-off. Left on, they fail the check of `fidant-ci-deploy`'s and `fidant-release`'s inline policies in step 6 of `docs/decisions/0060-deploy-boundary-and-ci-qualifier.md`.

   ```sh
   for P in fidant-dns fidant-poc; do for r in $(aws iam list-roles --query 'Roles[].RoleName' --output text --profile "$P"); do [ "$(aws iam list-role-policies --role-name "$r" --query "contains(PolicyNames, 'AWSRevokeOlderSessions')" --output text --profile "$P")" = True ] && aws iam delete-role-policy --role-name "$r" --policy-name AWSRevokeOlderSessions --profile "$P" && [ "$(aws iam list-role-policies --role-name "$r" --query "contains(PolicyNames, 'AWSRevokeOlderSessions')" --output text --profile "$P")" = False ] && echo "lifted $P $r"; done; done 2>&1 | mask
   ```

   - It reads every role of both accounts, and must print `lifted <profile> <role>` for each role revoked: step 1's eleven lines with `lifted` in place of `revoked`, and a line for each role step 3 revoked and kept. Each comes only once `list-role-policies` no longer names the policy.
   - Run it again: it must print nothing.

## What stays exposed

- Whatever the sessions read or copied before the cut-off.
- The Slack tokens that a bad server kept from installs while it ran. Each carries the `commands` scope, and no page read says a new client secret ends them (0155).
- The previous signing secret, for as long as Slack takes it, which its page doesn't say.
- What the trail doesn't log (step 3).
- A maintainer's own sign-in, when they or a session of theirs ran code from a checkout that held a bad merge: no step here ends it.
