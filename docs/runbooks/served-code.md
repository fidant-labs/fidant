# The check of what fidant.se serves

`.github/workflows/served-code.yml` compares fidant.se with a build of `production` after each push to `production` and on a schedule (`docs/decisions/0183-prove-the-served-code.md`; "Checking what fidant.se serves" in `docs/how-fidant-works.md` says what it compares and what it can miss). The schedule asks for a run every hour, but GitHub can start one hours late.

It opens the issue "Served code check failed", or comments on the open one, when fidant.se differs from the build or when it couldn't compare everything. Anyone can open an issue with that title and comment on the real one, so go by the author, `github-actions[bot]`, of the issue and of each comment.

No alarm tells you when the check itself has stopped. The [list of runs](https://github.com/fidant-labs/fidant/actions/workflows/served-code.yml) shows when one last passed.

Run every command here from a clone of the repository, in your own terminal, not in a Claude Code session.

## When the issue says that fidant.se answered with something else

Whoever sees it first acts on it.

1. Open the run. The log of its `compare` job lists each address that differs, and how. The list after the last wait is the one that counts. By then the job has waited for the releases and infra deploys in progress, at most 30 minutes.
2. Look for an innocent cause:
   - A release failed and left the old pages up. An open issue "Release failed" says so: follow `release-failures.md`.
   - A release or an infra deploy was still in progress after 30 minutes. The last lines before the last list then say `a release or an infra deploy is in progress`. Wait for it to end, then re-run the check's failed jobs.
   - Only headers differ, and the newest `deploy-infra.yml` run failed: `FidantPages` still runs the older edge function. Fix the deploy.
   - A maintainer's stop is up. Every address then has `status 503`, and each run comments until the stop is lifted (`malicious-release.md`).
3. If none of these explains every line, treat it as a bad release and follow `malicious-release.md` at once. Its stop doesn't help when the attacker controls the CDN or the domain.
4. Close the issue once a later run has passed. A release that you re-run makes no push, so start the check yourself when it has ended: `gh workflow run served-code.yml`.

## When the issue says that the check did not finish or did not compare everything

This is no sign by itself that fidant.se serves something else. The run's log says why:

- `no answer` and an address: fidant.se gave no whole answer there, twice. Open https://fidant.se yourself. If it doesn't answer you either, or the log or your browser names a problem with the certificate, find out why before you do anything else: someone who took over the domain can cause that too. Otherwise re-run the failed jobs.
- `is missing`, `is neither a file nor a directory` or `site.js in this checkout doesn't serve`: the build isn't whole, or it doesn't match `apps/infra/edge/site.js` on `main`. That happens when `main` adds or removes a page, or adds a file to `apps/web/public`, and `production` doesn't have that merge yet. If the issue "Promote failed" is open, follow `release-failures.md`. If not, and a re-run of all jobs says the same, find out what changed the build.
- Anything else, such as a failed install or a job that ran out of time: re-run the failed jobs.

Close the issue once a later run has passed.

A run that is red with no issue is one during which `production` moved on, so its build was too old to judge by. The push that moved it started a new run.

## Check after the first merge: a build changed on purpose opens the issue

The check counts as working only after this.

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
