# The check of what fidant.se serves

`.github/workflows/served-code.yml` compares fidant.se with a build of `production`, and with the signed list of the newest release's files, after each push to `production` and on a schedule (`docs/decisions/0183-prove-the-served-code.md`; "Checking what fidant.se serves" in `docs/how-fidant-works.md` says what it compares and what it can miss). The schedule asks for a run every hour, but GitHub starts it only several times a day.

It opens the issue "Served code check failed", or comments on the open one, when fidant.se differs from the build or the list, when the list is missing in one or both of its places, or when it couldn't compare everything. The issue says what each of the two comparisons found. Anyone can open an issue with that title and comment on the real one, so go by the author, `github-actions[bot]`, of the issue and of each comment.

The alarm "Fidant site check has stopped" emails budget-alert@fidant.se when no scheduled run has passed for more than a day (`docs/decisions/0196-alarm-when-the-site-check-stops.md`). The [list of runs](https://github.com/fidant-labs/fidant/actions/workflows/served-code.yml) shows when one last passed.

Run every command here from a clone of the repository, in your own terminal, not in a Claude Code session.

## When the issue says that fidant.se answered with something else

Whoever sees it first acts on it.

1. Open the run. The log of its `compare` job lists each address that differs from the build, and that of its `attested` job each that differs from the signed list, and how. The list after the last wait is the one that counts. By then the job has waited for the releases and infra deploys in progress, at most 30 minutes.
2. Look for an innocent cause:
   - A release failed and left the old pages up. An open issue "Release failed" says so: follow `release-failures.md`.
   - A release or an infra deploy was still in progress after 30 minutes. The last lines before the last list then say `a release or an infra deploy is in progress`. Wait for it to end, then re-run the check's failed jobs.
   - Only headers differ, and the newest `deploy-infra.yml` run failed: `FidantPages` still runs the older edge function. Fix the deploy.
   - A maintainer's stop is up. Every address then has `status 503`, and each run comments until the stop is lifted (`malicious-release.md`).
   - Only one of the two comparisons found a difference. Then the release's build and the check's build of the same commit differ. Build the commit yourself on a machine you can throw away: `node .github/scripts/check-served.ts`. If your build matches fidant.se, find out what changed the check's build. If it doesn't, this is no innocent cause.
3. If none of these explains every line, treat it as a bad release and follow `malicious-release.md` at once. Its stop doesn't help when the attacker controls the CDN or the domain.
4. Close the issue once a later run has passed. A release that you re-run makes no push, so start the check yourself when it has ended: `gh workflow run served-code.yml`.

## When the issue says that a signed list is missing

Each release puts its list in two places, GitHub's attestation store and `https://fidant.se/attestations/<commit>.json`, and doesn't wait for either.

- `only one of the list's two places has it`: fidant.se answered with the files on the list in the other place, at every address checked.
- `No signed list of the newest release's files could be verified`: this comparison can't tell what fidant.se serves. The release may have made none, but a swapped site can look like this too. Go by the comparison with a build. If the issue says anything else about it than that fidant.se answered with a build, build the commit yourself as in step 2 of the section above, before you look for the list.

1. The log of the run's `attested` job has a line `no list from <place>: <why>` for each place without one, and a line `refused a list from <place>: <why>` for a list that didn't pass. A refusal by `gh attestation verify` that doesn't say what didn't match can also mean that `gh` couldn't reach Sigstore: re-run the failed jobs.
2. With `sha` set to the commit in those lines, `gh run list --repo fidant-labs/fidant --workflow release.yml --branch production --commit "$sha" --limit 1 --json databaseId --jq '.[0].databaseId'` prints the release's run ID. With it, `gh run view <run id> --repo fidant-labs/fidant --json jobs --jq '.jobs[] | [.databaseId, .name, .conclusion] | @tsv'` prints each job's ID, name and conclusion.
3. If `release / attest` or `release / copy` did not end in `success`, its log says why. Re-run it: `gh run rerun --repo fidant-labs/fidant --job <job id>`. After `attest`, `copy` runs again too. GitHub keeps the files they need for 30 days. If it fails again, the next release makes a list of its own.
4. If both ended in `success`, a list that was there is gone, was replaced or is buried. Many `refused a list from GitHub's attestation store` lines in the run's log mean that someone put attestations of their own in front of it: look for the real one under Attestations in the Actions tab, and find out who ran the workflow that made the others. After a clean of the bucket (`malicious-release.md`) that is expected for the copy on fidant.se: re-run `release / copy` as in step 3. Otherwise find out who did it. At GitHub, someone with the right to can delete it under Attestations in the Actions tab. In the bucket, the release's role can't delete, but a maintainer signed in to AWS and an infra deploy job can, and the bucket keeps the versions of a deleted file. A list in the other place is still good: step 4 of "Check after the first merge: the first signed list" checks one by hand. Re-running `attest` as in step 3 makes a new list.
5. When the run has ended, start the check with `gh workflow run served-code.yml`, and close the issue once it has passed.

## When the issue says that a comparison did not finish or did not compare everything

It can't tell what fidant.se serves, and a swapped site can look like this too. The run's log says why:

- `no answer` and an address: fidant.se gave no whole answer there, twice. Open https://fidant.se yourself. If it doesn't answer you either, or the log or your browser names a problem with the certificate, find out why before you do anything else: someone who took over the domain can cause that too. Otherwise re-run the failed jobs.
- `is missing`, `is neither a file nor a directory` or `site.js in this checkout doesn't serve`: the build isn't whole, or it doesn't match `apps/infra/edge/site.js` on `main`. That happens when `main` adds or removes a page, or adds a file to `apps/web/public`, and `production` doesn't have that merge yet. If the issue "Promote failed" is open, follow `release-failures.md`. If not, and a re-run of all jobs says the same, find out what changed the build.
- `is incomplete or doesn't match site.js in this checkout`, in the `attested` job: the same as above, for the signed list. If the log also has a line that starts with `different` and says `body differs`, follow the first section instead.
- `no signed list of <commit> was found, and a place that may hold one gave no usable answer`, in the `attested` job: GitHub or fidant.se didn't answer. Re-run the failed jobs.
- Anything else, such as a failed install or a job that ran out of time: re-run the failed jobs.

Close the issue once a later run has passed.

A run that is red with no issue is one during which `production` moved on, so its build was too old to judge by. The push that moved it started a new run.

## When "Fidant site check has stopped" goes off

A function in `FidantApp` asks GitHub every hour for the newest scheduled run that passed. The alarm goes off after six looks in a row that found none from the last 24 hours or got no usable answer. When the check has stopped, that is 29 to 30 hours after the last good run started. Refused looks can set it off sooner, and looks that stop by themselves later (0196). Runs after a release, or that you start yourself, don't count. It can also go off right after the deploy that adds it, before the first look, and then goes back to OK within about an hour.

Until you know why it went off, treat the check as off: a swapped site would open no issue. **When neither maintainer can explain what you find, it is a break-in**, also when no step below names it. Then find out whose access was used: `malicious-commit.md` when a commit did it, "If a key leaks" in `agent-app.md` when a change on GitHub did, and the end of "Checking the Identity Center alarm" in `fidant-watch.md` when a change in AWS did. Unless a commit did it, do step 3 at once too.

1. **See whether the check runs.** Four commands show it:

   ```sh
   gh run list --repo fidant-labs/fidant --workflow served-code.yml --event schedule --limit 10
   gh api repos/fidant-labs/fidant/actions/workflows/served-code.yml --jq .state
   gh api repos/fidant-labs/fidant/actions/permissions --jq .enabled
   git fetch origin && git show origin/main:.github/workflows/served-code.yml | grep -A 1 '^  schedule:'
   ```

   When nothing is turned off, the last three print `active`, `true`, and `schedule:` with `- cron: "17 * * * *"` under it.
   - A scheduled run from the last 24 hours passed: the check runs, and the looks are at fault. Go to step 2.
   - The newest runs failed, and the issue "Served code check failed" is open: it says why. Follow the sections above.
   - Something is turned off or gone, or the newest runs were skipped, cancelled, or failed without an issue: `git log -p -5 origin/main -- .github/workflows/served-code.yml .github/scripts/check-served.ts .github/scripts/signed-list.ts` shows the last commits that changed the check. Ask the other maintainer about them and about the rest. Two things explain themselves: the state `disabled_inactivity`, because GitHub turns a schedule off after 60 days without activity, and a red run whose log says `production moved from`.
   - Everything is on, those commits are known to you, and there are no new runs: GitHub isn't starting the schedule. https://www.githubstatus.com may say why. Start the check by hand once a day, as in step 3, until it does.

2. **See what is wrong with the looks.** In one bash or zsh shell, after `aws sso login --sso-session fidant`, look now. A good look also puts the alarm back to OK, which sends that email:

   ```sh
   P=(--profile fidant-poc --region eu-north-1)
   f=$(aws cloudwatch describe-alarms --alarm-names "Fidant site check has stopped" --query 'MetricAlarms[0].Dimensions[0].Value' --output text "${P[@]}")
   look() {
     out=$(mktemp)
     aws lambda invoke --function-name "$f" --cli-binary-format raw-in-base64-out --payload "{\"time\":\"$1\"}" "${P[@]}" "$out" >/dev/null && jq -r '.errorMessage? // .' "$out"
   }
   look "$(jq -nr 'now | floor | todate')"
   ```

   It prints `The last good scheduled run started <time>.` when all is well. Then list the failed looks of the last 24 hours. Take a longer time than `86400` seconds when the alarm's email is older than 18 hours:

   ```sh
   g=$(aws lambda get-function-configuration --function-name "$f" --query LoggingConfig.LogGroup --output text "${P[@]}")
   aws logs filter-log-events --log-group-name "$g" --start-time "$(jq -nr '(now - 86400) * 1000 | floor')" --filter-pattern '"Invoke Error"' --query 'events[].message' --output json "${P[@]}" | jq -r '(.[] | rtrimstr("\n")), "end"'
   ```

   It prints a line for each failed look, which starts with its time, and then `end`. No `end` means that a call failed.
   - Six or more lines, an hour apart, up to the time of the email, that say `GitHub answered 403` or `429`: a false alarm. GitHub refused the looks, probably because others behind the same AWS address used up its limit. If it comes back, the alarm needs more looks in a row.
   - Six or more such lines that say `No good scheduled run`: the list in step 1 shows whether runs failed for a while. If it only has a gap, GitHub was late, or someone turned the check off and on again, or deleted runs. Search the organization's audit log, as step 8 of "If a key leaks" in `agent-app.md` does, for `action:workflows.disable_workflow`, `action:workflows.enable_workflow` and `action:workflows.delete_workflow_run`. GitHub was late only when it shows nothing that you can't explain.
   - `GitHub answered` with a number from 500 up, `fetch failed` or a timeout: a false alarm when https://www.githubstatus.com shows an outage at those hours. Otherwise go on as for anything else.
   - `GitHub answered 404`: the public can't see the workflow or the repository, though a maintainer's `gh` may. Find out who renamed it, deleted it or made it private.
   - Anything else, such as fewer lines, another message or an error from `aws`: someone may have changed the looks. Check what starts them:

     ```sh
     r=$(aws events list-rules --name-prefix FidantApp-SiteCheckSchedule --query 'Rules[].Name' --output text "${P[@]}")
     aws events describe-rule --name "$r" --query '[State,ScheduleExpression]' --output text "${P[@]}"
     aws events list-targets-by-rule --rule "$r" --query 'Targets[].Arn' --output text "${P[@]}" | grep -c ":function:$f\$"
     ```

     It must print `ENABLED` and `rate(1 hour)`, separated by a tab, and then `1`. Look at the function in the Lambda console too: its errors, its concurrency and its last change. "Finding the calls behind an alarm" in `docs/decisions/0087-detect-ways-back-in.md` shows who made a change. Run it in another shell, because it sets `f` too, once with `f="Fidant AWS write to an alarm, log or mail service"` for the rule and once with `f="Fidant AWS write to a compute service"` for the function, and with a time in place of `86400` that reaches back before the last good look.

3. **Start the check.** Turn it on if it was off, `gh workflow enable served-code.yml --repo fidant-labs/fidant`, and start a run now, `gh workflow run served-code.yml --repo fidant-labs/fidant`. That run says what fidant.se serves now, but doesn't count for the alarm, which goes back to OK only after GitHub has started a scheduled run and it has passed. While Actions is off for the repository, no run starts. Don't turn it on for this: "If a key leaks" keeps it off until its step 7, which has the command that also sets the limits on actions. Compare by hand instead, with `node .github/scripts/check-served.ts` on a machine you can throw away.

## Check after the deploy: the alarm for a stopped check

**Not run yet.** A maintainer runs this once after the deploy that adds the alarm, and again after a change to the function or the alarm. An agent runs none of it. An output that differs from the one given stops it until a maintainer knows why. Tell the other maintainer first, because step 4 sends emails and sets off "Fidant AWS write to an alarm, log or mail service". So can the deploy itself, with other "Fidant AWS ..." alarms.

1. **AWS reaches GitHub.** Run the first block of step 2 of the section above. It must print `The last good scheduled run started <time>.`, with the start of the newest green run that `gh run list --repo fidant-labs/fidant --workflow served-code.yml --event schedule --status success --limit 1 --json createdAt --jq '.[0].createdAt'` prints.
2. **A check that has stopped makes the look fail.** In the same shell, give it a time two days ahead: `later=$(jq -nr 'now + 172800 | floor | todate') && echo "$later" && look "$later"`. It must print that time, and then `No good scheduled run in the 24 hours before <that time>. The last one started <time>.`, with the start from step 1.
3. **The alarm is at rest.** An hour or more after the deploy, `aws cloudwatch describe-alarms --alarm-names "Fidant site check has stopped" --query 'MetricAlarms[0].StateValue' --output text "${P[@]}"` must print `OK`. Step 2 can't set it off, because the good look of step 1 still counts.
4. **The alarm emails, and goes back to OK.** Set it off by hand. CloudWatch puts it back at its next look at the numbers:

   ```sh
   t=$(jq -nr 'now | floor | todate')
   aws cloudwatch set-alarm-state --alarm-name "Fidant site check has stopped" --state-value ALARM --state-reason "A maintainer tries the alarm" "${P[@]}" && echo set
   ```

   It must print `set`. Wait 10 minutes, and run:

   ```sh
   aws cloudwatch describe-alarm-history --alarm-name "Fidant site check has stopped" --start-date "$t" --output json "${P[@]}" | jq -r '[.AlarmHistoryItems[].HistorySummary] | "\(map(select(test("to ALARM$"))) | length) \(map(select(test("to OK$"))) | length) \(map(select(startswith("Successfully executed action"))) | length)"'
   ```

   It must print `1 1 2`: once to ALARM, once back to OK, and two emails handed to the topic. budget-alert@fidant.se must have both, one that says ALARM and one that says OK.
5. **The looks run by themselves, and GitHub answers them.** A day or more after the steps above. In a new shell, first sign in and run the first block of step 2 of the section above again, which sets `P` and `f`. Then:

   ```sh
   since=$(jq -nr 'now - 86400 | floor | todate'); now=$(jq -nr 'now | floor | todate')
   aws cloudwatch get-metric-statistics --namespace AWS/Lambda --metric-name Errors --dimensions Name=FunctionName,Value="$f" --statistics Sum SampleCount --period 86400 --start-time "$since" --end-time "$now" --output json "${P[@]}" | jq -r '"looks \([.Datapoints[].SampleCount] | add | floor) failed \([.Datapoints[].Sum] | add | floor)"'
   ```

   It must print `looks 24 failed 0`, or 23 or 25 looks. If some failed, step 2 of the section above says why. A few that say `GitHub answered 403` or `429`, spread over the day, are harmless. Three or more of them in a row make a false alarm likely, and the alarm then needs more looks in a row (0196, Consequences).

## Check after the first merge: a build changed on purpose opens the issue

This passed on 2026-12-26. Run it again after a change to the workflow's `compare` or `report` job.

1. On a branch, make the workflow change one file after it builds: `git fetch origin && git switch -c test-served-code origin/main && perl -pi -e 's|(run: pnpm --filter \@fidant/web build)$|$1 && echo changed >>apps/web/dist/robots.txt|' .github/workflows/served-code.yml && git diff --shortstat` must print ` 1 file changed, 1 insertion(+), 1 deletion(-)`.
2. Push it and run it: `git commit -qam "test: change the build that the served code check compares" && git push -u origin test-served-code && gh workflow run served-code.yml --ref test-served-code`. Open no pull request from it.
3. After about 5 minutes, `gh run list --workflow served-code.yml --branch test-served-code --limit 1 --json databaseId,conclusion --jq '.[0] | [.databaseId,.conclusion] | @tsv'` must print the run's ID and `failure`. While the run is going, nothing follows the tab.
4. With that ID, `gh run view <run id> --log | grep -oE 'different /.*|production moved .*'` must print this line twice, and nothing else:

   ```
   different /robots.txt (robots.txt): status 200, body differs
   ```

   If it prints a line that starts with `production moved`, a merge came in between and no issue follows: run the `gh workflow run` command again, then step 3.
5. `gh api --paginate 'repos/fidant-labs/fidant/issues?state=open&per_page=100' --jq '.[] | select(.title == "Served code check failed" and .user.login == "github-actions[bot]") | .number'` must print one number. With it, `gh issue view <number> --json body,comments --jq '[.body, .comments[].body] | map(select(contains("actions/runs/<run id>") and contains("fidant.se answered with something else"))) | length'` must print `1`.
6. Clean up: `gh issue close <number> --comment "This was a test of the check: the build was changed on purpose. fidant.se was not."`, then `git push origin --delete test-served-code`.

## Check after the first merge: the first signed list

This passed on 2026-12-26, and 0183 is Accepted since. Run it again after a change to the release's `attest` or `copy` job or to the check's `attested` job. Run it in a clone at `main` (`git fetch origin && git switch --detach origin/main`), with the GitHub CLI and Node 26.

1. `sha=$(git ls-remote https://github.com/fidant-labs/fidant refs/heads/production | cut -f1)`, and then `gh run list --repo fidant-labs/fidant --workflow release.yml --branch production --commit "$sha" --limit 1 --json databaseId,conclusion --jq '.[0] | [.databaseId, .conclusion] | @tsv'` must print the run's ID and `success`. While the run is going, nothing follows the tab.
2. With that ID, `gh run view <run id> --repo fidant-labs/fidant --json jobs --jq '.jobs[] | select(.name | test("attest|copy")) | [.name, .conclusion] | @tsv'` must print `release / attest` and `release / copy`, each with `success`.
3. `node .github/scripts/check-served.ts --attested` must print `compared with the signed list from https://fidant.se/attestations/<sha>.json` and end with `fidant.se served the files on the signed list of <sha> at every address checked`. No line may start with `no list from` or `refused a list from`. If it says that production moved, start again at 1.
4. Look at the list without our script. In an empty directory:

   ```
   curl -fsS "https://fidant.se/attestations/$sha.json" -o list.json
   curl -fsS https://fidant.se/robots.txt -o robots.txt
   check() {
     gh attestation verify robots.txt --bundle list.json --repo fidant-labs/fidant --cert-identity https://github.com/fidant-labs/fidant/.github/workflows/release-jobs.yml@refs/heads/main --source-digest "$sha" --deny-self-hosted-runners --format json --jq '.[0].verificationResult.statement.subject | length' "$@"
   }
   check --source-ref refs/heads/production
   check --source-ref refs/heads/main
   ```

   The first `check` must print the number of page files, 212 on 2026-12-26. The second must fail with `expected SourceRepositoryRef to be refs/heads/main, got refs/heads/production`.
5. Back in the clone, see a missing list reported. On a branch, make the workflow hide the copy on fidant.se from the check, which itself stays `main`'s:

   ```
   git switch -c test-missing-list
   perl -0pi -e 's|(  attested:\n.*?        env:\n)|$1          NODE_OPTIONS: --import=data:text/javascript,globalThis.fetch=((f)=>(u,o)=>f(u.replace(/se.attestations/,`se/none`),o))(fetch)\n|s' .github/workflows/served-code.yml
   git diff --shortstat
   ```

   The last command must print ` 1 file changed, 1 insertion(+)`. Then `git commit -qam "test: hide the copy of the signed list from the check" && git push -u origin test-missing-list && gh workflow run served-code.yml --ref test-missing-list`. Open no pull request from it.
6. After about 5 minutes, `gh run list --workflow served-code.yml --branch test-missing-list --limit 1 --json databaseId,conclusion --jq '.[0] | [.databaseId,.conclusion] | @tsv'` must print the run's ID and `failure`. The issue "Served code check failed" by `github-actions[bot]` must then hold, for that run, `fidant.se answered with a build of the newest commit on production.` and `fidant.se answered with the files on the signed list of the newest release, but only one of the list's two places has it.`
7. Clean up: `gh issue close <number> --comment "This was a test of the check. The signed list was not missing."`, then `git switch --detach origin/main && git push origin --delete test-missing-list`.
