# The hourly check of what fidant.se serves

`.github/workflows/served-code.yml` compares fidant.se with a build of `production` about every hour (`docs/decisions/0183-prove-the-served-code.md`; "Checking what fidant.se serves" in `docs/how-fidant-works.md` says what it compares and what it can miss). It has two alarms:

- The issue "Served code check failed", which the workflow opens or comments on when fidant.se differs from the build, or when the check didn't finish. Anyone can open an issue with that title and comment on the real one, so go by the author, `github-actions[bot]`, of the issue and of each comment.
- The CloudWatch alarm "Fidant served code not checked for 3 hours" (`FidantApp`, eu-north-1), which emails the relay alarms' subscribers. A Lambda function asks GitHub's public API every 10 minutes for the newest scheduled run that passed. A look fails when that run started more than 2 hours ago or GitHub doesn't answer, and the alarm goes off after an hour of failed or missing looks. It costs about $0.10 a month.

Run every command here from a clone of the repository, in your own terminal, not in a Claude Code session.

## When the issue says that fidant.se answered with something else

Whoever sees it first acts on it.

1. Open the run. The log of its `compare` job lists each address that differs, and how. By then it has waited for the releases and infra deploys in progress, at most 30 minutes.
2. Look for an innocent cause:
   - A release failed and left the old pages up. An open issue "Release failed" says so: follow `release-failures.md`.
   - Only headers differ, and the newest `deploy-infra.yml` run failed: `FidantPages` still runs the older edge function. Fix the deploy.
   - A maintainer's stop is up. Every address then has `status 503`, and each hourly run comments until the stop is lifted (`malicious-release.md`).
3. If none of these explains every line, treat it as a bad release and follow `malicious-release.md` at once. Its stop doesn't help when the attacker controls the CDN or the domain.
4. Close the issue once a scheduled run has passed.

## When the issue says that the check did not finish

The run's log says why. The run says nothing about what fidant.se serves, so re-run its failed jobs or wait for the next one. Close the issue once a scheduled run has passed.

A run that is red with no issue is one during which `production` moved on, so its build was too old to judge by. The next run checks the new one.

## When the alarm goes off

1. `gh api repos/fidant-labs/fidant/actions/workflows/served-code.yml --jq .state` prints `active` when the workflow is on. GitHub turns a schedule off after 60 days without activity (`disabled_inactivity`), and anyone with write access can turn it off (`disabled_manually`). If you can't explain who turned it off, tell the other maintainer. `gh workflow enable served-code.yml` turns it on again.
2. `gh run list --workflow served-code.yml --event schedule --limit 5` lists the newest runs. If they failed, the issue above has the reason.
3. If a run passed within the last 2 hours, the function can't read GitHub. Its log says what GitHub answered:

   ```
   g=$(aws cloudformation describe-stack-resources --stack-name FidantApp --query "StackResources[?starts_with(LogicalResourceId, 'ServedCodeLogs')].PhysicalResourceId" --output text --region eu-north-1 --profile fidant-poc) && aws logs filter-log-events --log-group-name "$g" --start-time "$((($(date +%s) - 3600) * 1000))" --query 'events[].message' --output text --region eu-north-1 --profile fidant-poc | grep -oE 'the last good run started [0-9TZ:-]+|the last good run started never|GitHub answered [0-9]+' | sort | uniq -c
   ```

   It prints one line per reason with a count, and nothing when no look failed. `GitHub answered 403` or `429` means that GitHub refuses the address the function calls from, which it shares with other AWS customers. GitHub allows an address 60 calls an hour without a sign-in.

The alarm goes back to OK, with an email, within about 10 minutes of a look that passes.

## Checks after the first merge

The first deploy of `FidantApp` with the alarm sends an ALARM email, because no look has passed yet, and an OK email after the first scheduled run that passes. The check counts as working only after both checks below. Sign in first with `aws sso login --sso-session fidant`.

### A build changed on purpose opens the issue

1. On a branch, make the workflow change one file after it builds: `git fetch origin && git switch -c test-served-code origin/main && perl -pi -e 's|(run: pnpm --filter \@fidant/web build)$|$1 && echo changed >>apps/web/dist/robots.txt|' .github/workflows/served-code.yml && git diff --shortstat` must print ` 1 file changed, 1 insertion(+), 1 deletion(-)`.
2. Push it and run it: `git commit -qam "test: change the build that the served code check compares" && git push -u origin test-served-code && gh workflow run served-code.yml --ref test-served-code`. Open no pull request from it.
3. After about 5 minutes, `gh run list --workflow served-code.yml --branch test-served-code --limit 1 --json databaseId,conclusion --jq '.[0] | [.databaseId,.conclusion] | @tsv'` must print the run's ID and `failure`. While the run is going, nothing follows the tab.
4. With that ID, `gh run view <run id> --log | grep -oE 'different /.*|production moved .*'` must print this line twice, and nothing else:

   ```
   different /robots.txt (robots.txt): status 200, body differs
   ```

   If it prints a line that starts with `production moved`, a merge came in between and no issue follows: run the `gh workflow run` command again, then step 3.
5. `gh api --paginate 'repos/fidant-labs/fidant/issues?state=open&per_page=100' --jq '.[] | select(.title == "Served code check failed" and .user.login == "github-actions[bot]") | .number'` must print one number. With it, `gh issue view <number> --json body,comments --jq '[.body, .comments[].body] | map(select(contains("actions/runs/<run id>") and contains("fidant.se answered with something else"))) | length'` must print `1`.
6. Clean up: `gh issue close <number>`, then `git push origin --delete test-served-code`.

### A disabled workflow sets off the alarm

1. `aws cloudwatch describe-alarms --alarm-names "Fidant served code not checked for 3 hours" --query 'MetricAlarms[].StateValue' --output text --region eu-north-1 --profile fidant-poc` must print `OK`. If it prints `ALARM`, wait for a scheduled run that passes first, because an alarm that is already on proves nothing.
2. `gh workflow disable served-code.yml && gh api repos/fidant-labs/fidant/actions/workflows/served-code.yml --jq .state` must print `disabled_manually`.
3. Read when the last good run started: `gh run list --workflow served-code.yml --event schedule --status success --limit 1 --json createdAt --jq '.[0].createdAt'`. From 3 hours and 20 minutes after that time, the command in step 1 must print `ALARM`, and an email with `ALARM: "Fidant served code not checked for 3 hours"` in its subject must have come to `budget-alert@fidant.se`.
4. `gh workflow enable served-code.yml && gh api repos/fidant-labs/fidant/actions/workflows/served-code.yml --jq .state` must print `active`. After the next scheduled run that passes, usually within 2 hours, the command in step 1 must print `OK`.
