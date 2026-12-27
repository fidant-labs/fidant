# Taking a bad release off fidant.se

Follow these steps when fidant.se serves a release that no maintainer can explain, for example after a key of the App `fidant-agent` leaked (`agent-app.md`). `docs/decisions/0154-take-a-bad-release-off-fidant-se.md` weighs the ways to do it. A revert alone is slow, and a release deletes no file from the pages bucket, so a file the bad release added stays reachable after the revert, and a service worker it registered can go on running in visitors' browsers. So the steps stop fidant.se at its edge function at once, revert as usual, delete what the revert's build lacks, and lift the stop. `docs/runbooks/malicious-release.sh` runs steps 1 and 3 to 5.

Run every command from the root of a clone of the repository, in your own terminal, not in a Claude Code session: a session's `gh` acts as the App, whose installation step 1 of "If a key leaks" in `agent-app.md` suspends. The script hides every `aws` error, because an access error names the account, so a failure prints only the script's own line about the part that failed. No step has run against AWS yet. "Trying it" below says how to try the parts that can be tried without taking fidant.se down.

0. Before you start:
   - When a key of the App may be the cause, suspend the App first (step 1 of "If a key leaks" in `agent-app.md`). Until then whoever holds the key can re-run an older `deploy-infra.yml` run, which publishes the code of its own commit over the stop.
   - Tell the other maintainer. Steps 1 and 5 put code in fidant.se's CloudFront function with `update-function`, which trips the alarms "Fidant AWS code or box created" and "Fidant AWS write to a site service" (`apps/infra/src/watch.ts`). Step 4 invalidates fidant.se's distribution with your sign-in, which trips the second of them too (0195). The alarms email the topic's subscribers (`fidant-watch.md`).
   - Sign in with `aws sso login --sso-session fidant`. The script uses the profile `fidant-poc` and stops unless it is a maintainer's own sign-in. Once signed in, it prints `signed in as AWSReservedSSO_<permission set>`.
   - The machine needs AWS CLI v2, `gh` signed in as you, Node 26, openssl, jq and curl 7.84 or later, which has `%header{}`. `node -v | grep -q '^v26\.' && aws --version 2>&1 | grep -q '^aws-cli/2\.' && jq --version >/dev/null && openssl version >/dev/null && curl -V | awk 'NR == 1 { split($2, v, "."); exit !(v[1] > 7 || (v[1] == 7 && v[2] >= 84)) }' && gh run list --repo fidant-labs/fidant --workflow release.yml --limit 1 --json databaseId --jq length` must print `1`. When it prints nothing, a tool is missing or too old: run the parts one at a time to find which.
   - Freeze `FidantPages` until step 5. While the stop is up, run no `FidantPages` deploy: merge nothing to `main` that `deploy-infra.yml` deploys (its path list is in `AGENTS.md`: `apps/infra/**` and the root files it names, other than Markdown under `apps/infra/`, and `.github/workflows/deploy-infra.yml` itself), never run `cdk deploy FidantPages` by hand, and re-run no run of `deploy-infra.yml`, because each of them publishes the code it was run from over the stop: its own commit's for a run, your working copy's for a hand deploy. If the revert itself changes those paths, its `deploy-infra.yml` run publishes `main`'s code over the stop: run `stop` again once that run ends. Clean and lift refuse until the stop is up again.
   - Check out `main`'s tip: `git fetch origin && git switch --detach refs/remotes/origin/main`. Step 5 and `try` build the edge code from `origin/main`: they run its `apps/infra/src/edge-code.ts` with Node and publish what it makes of `apps/infra/edge/site.js`. `git log -5 --format='%h %an %s' refs/remotes/origin/main -- docs/runbooks/malicious-release.sh apps/infra/edge apps/infra/src/edge-code.ts` lists the last changes to the script and that code, and a maintainer must be able to explain every line.
1. Stop fidant.se: run `bash docs/runbooks/malicious-release.sh stop`. The freeze of step 0 holds from here until step 5.
   - It reads the fidant.se distribution's ID from `FidantPages`'s output `SiteDistributionId` and its function's name from the distribution, and saves the function's live code to a file in your home folder. It puts the down code in the function's `DEVELOPMENT` stage, which serves nothing, and runs `test-function` on `/`, `/signals.json` and a worker's update check of `/sw.js`. Only when the first two get 503 and the third gets the worker does it publish. Then it waits until fidant.se answers `503 1` from the edge nearest you, and until the distribution has deployed the code to every edge. It needs nothing from GitHub, so it works while Actions is off. The waits can be silent for several minutes, and it gives up after 15 minutes (35 for `deployed after`).
   - It refuses while `FidantPages` is mid-operation, because that stack's deploy can publish over the stop: `FidantPages: it is <status>, and its deploy can publish over this; run this again once it has settled`. Any error before `down code answers 503 and the worker` leaves fidant.se as it was, since nothing is published until the test passes. Running it again is safe: it puts, tests and publishes the down code again. When fidant.se already runs the down code, it saves nothing, prints `fidant.se already runs the down code` and goes on.
   - It must print, in this order:

     ```
     signed in as AWSReservedSSO_<permission set>
     fidant.se distribution <id>
     fidant.se function <name>
     saved fidant.se's live code to ~/fidant.se-live-<UTC time>.js
     down code answers 503 and the worker (compute utilization <n>, for information)
     fidant.se distribution InProgress
     fidant.se down after <n> s
     fidant.se answers the worker
     fidant.se deployed after <n> s
     ```

     `~` stands for the path of your home folder. When the distribution had already deployed, the `distribution` line reads `fidant.se distribution already Deployed, so deployed after is not measured` and no `deployed after` line follows. On a re-run after a publish, `fidant.se already runs the down code` stands in place of the `saved` line. `down after` is the time until the edge nearest you served the stop, and `deployed after` the time until every edge did. Nobody has measured them on fidant.se yet. Keep the saved file, `fidant.se-live-<UTC time>.js` in your home folder: it is the code fidant.se ran before the stop. After a re-run that follows a publish, keep the first file, because a re-run saves nothing then.
   - A `deploy-infra.yml` run that was already queued or running when the stop went up publishes the code of its own commit over it when its `FidantPages` update runs, and `stop` refuses only while that update is in progress. So `gh run list --repo fidant-labs/fidant --workflow deploy-infra.yml --json databaseId,status --jq '.[] | select(.status != "completed") | .databaseId'` must print nothing. For each ID it prints, run `gh api -X POST repos/fidant-labs/fidant/actions/runs/<id>/force-cancel`, then the list again until it prints nothing, then `stop` again (it refuses while the cancelled run's `FidantPages` update is still in progress: wait and run it again). A cancelled run is re-run after step 5 only as `AGENTS.md` (Merging) allows.
   - From any machine, `curl -s -o /dev/null -w '%{http_code} %header{x-fidant-down}\n' https://fidant.se/` must print `503 1`, and so must the same command for `https://fidant.se/signals.json`.
   - The down code answers every request to fidant.se itself, before the cache and the bucket, so no invalidation is needed. Every path, the link pages under `/r/` and `/s/` included, gets a 503 with `cache-control: no-store`, `strict-transport-security`, `x-fidant-down: 1`, a content security policy that allows nothing, `x-content-type-options: nosniff` and `referrer-policy: no-referrer`, and two lines of plain text: "This site is down while we fix a problem. Try again later." and "Webbplatsen är nere medan vi åtgärdar ett problem. Försök igen senare.". `bash docs/runbooks/malicious-release.sh down-code` prints the code.
   - The 503 on `/signals.json` stops the CLI, which reads it when it starts, unless `--signaling` names a server. The CLI's floor in `/cli.json` fails open.
   - A request with the header `Service-Worker: script`, which a browser sends when it checks a service worker for an update, gets 200 and a worker that unregisters itself, as `text/javascript`, at any path. That worker replaces the bad one, deletes the origin's caches, unregisters itself and navigates its pages again to their address without the `#` part, which Firefox and Safari need to reload them. The pages then get the 503.
2. Revert the bad merges and let the revert release, as usual, with the freeze of step 0 in mind. When the bad merge may have given a session AWS access (`malicious-commit.md`), the revert merges only after that runbook's step 3 up to and including its clean of the staging buckets (its image check follows the revert's release). When a key of the App leaked, that is step 7 of "If a key leaks" in `agent-app.md`, after its steps 1 to 6. Otherwise it is one pull request that reverts them (`AGENTS.md`, Releasing). `promote.yml` promotes the merge, or `promote-by-hand.md` says how. If the release ends red, `release-failures.md` says what to do. The release uploads the revert's build and invalidates `/*` while the stop is up, so visitors still get the 503, and the `served` check of `promote-by-hand.md` can't pass until step 5.
   - After `git fetch origin`, with `<revert sha>` the full sha of the revert's merge commit on `main` (with nothing to revert, a leaked key with no unexplained merge, `agent-app.md` step 7, it is `production`'s tip: `git rev-parse refs/remotes/origin/production`), `git merge-base --is-ancestor <revert sha> refs/remotes/origin/production && echo reverted` must print `reverted`. Only then is the revert released. Then `gh run list --repo fidant-labs/fidant --workflow release.yml --branch production --limit 1 --json databaseId,headSha,conclusion --jq '.[0] | [.databaseId,.headSha,.conclusion] | @tsv'` must print the run's ID, the sha that `git rev-parse refs/remotes/origin/production` prints and `success`, separated by tabs. If the release run is still going, wait until it ends and run the `gh run list` command again. Steps 3 to 5 take that ID and the revert sha as `<run id> <revert sha>`. The run must be the release of the revert, never the bad release's: until the revert is on `production`, the newest run is the bad release, and lifting with it would serve the bad build again. They refuse a run that does not contain the revert (`release run: <run id> does not contain <revert sha>`) and any other run.
   - Steps 3 to 5 download the run's `web` build, the exact files it uploaded, which GitHub keeps for 30 days.
3. Check the bucket, which writes nothing: `bash docs/runbooks/malicious-release.sh check <run id> <revert sha> 2>&1 | tee check.txt`.
   - It refuses unless the run is the newest release run on `production`, released `production`'s tip, ended in success and contains the revert, and its `web` build downloads. Then it lists every key in the bucket and prints each key the build lacks, as a JSON string on a line of its own, and then the counts. A key that holds a byte-identical copy of the unregistering worker is not listed and counts under `workers`.
   - It must print:

     ```
     run <run id> is production's newest release, and its web build is here
     signed in as AWSReservedSSO_<permission set>
     "<key>"
     ...
     extras: <n> workers: <m>
     ```

   - The list holds the files the bad release added, the assets of every earlier release and the releases' signed lists (`attestations/<commit>.json`). It needs no judgment: step 4 deletes every key on it, except that it puts the worker at each `.js` key outside `assets/`, which a bad page could have registered as a service worker for every page. Keep the output, `check.txt`, as the list for step 4's undo.
   - When it prints `release run: could not download run <run id>'s web build, which GitHub keeps 30 days; re-run that release as the runbook says, then this`, the build was deleted, its download failed or the run is over 30 days old. When `gh run view <run id> --repo fidant-labs/fidant --json createdAt --jq .createdAt` is over 30 days ago, GitHub refuses a re-run: merge a pull request that changes only Markdown outside `apps/infra/`, and once step 2's checks pass for its release run, run check again with that run's ID. Otherwise, re-run all jobs of the run with `gh run rerun <run id> --repo fidant-labs/fidant`. The re-run builds the same commit again, uploads that build and invalidates `/*`, behind the stop. Once `gh run view <run id> --repo fidant-labs/fidant --json status,conclusion --jq '.status + " " + .conclusion'` prints `completed success`, run check again.
   - When it refuses with any other `release run:` line, run step 2's checks again.
4. Clean the bucket: `bash docs/runbooks/malicious-release.sh clean <run id> <revert sha>`. While it runs, merge nothing to `main` and start no release run or re-run: a release that uploads after clean has listed the bucket can lose the new keys it uploaded, because clean deletes every key the run's build lacks.
   - It writes nothing unless step 3's checks pass, the stop is still up (`fidant.se: the stop is not up; run stop again first` when it isn't), `FidantPages` is not mid-operation, the bucket holds every file of the build, and its `pages/index.html`, which fidant.se serves at `/`, equals the build's. Then it puts the unregistering worker at each key the build lacks that ends in `.js` outside `assets/`, with the release's cache rule for files outside `assets/`. It deletes every other key the build lacks, one at a time with `delete-object` when the key holds a character that XML 1.0 can't carry and otherwise in batches of up to 1,000, invalidates `/*` on the fidant.se distribution, waits until that completes and lists the bucket again.
   - It must print:

     ```
     run <run id> is production's newest release, and its web build is here
     fidant.se is still down
     signed in as AWSReservedSSO_<permission set>
     fidant.se distribution <id>
     the bucket holds run <run id>'s build
     put the worker at <n> keys
     deleted <n> keys, whose versions stay under delete markers
     invalidated every path of the fidant.se distribution
     extras: 0 workers: <m>
     ```

   - The bucket is versioned, so a delete adds a delete marker and keeps the file's versions, and a script that clean overwrote keeps its bad version under the worker. They stay as evidence. The deletes also take the assets of earlier releases, so a page left open since before the stop can fail to load a part it hasn't loaded yet, until it is reloaded.
   - If it refuses because the bucket lacks files of the build or holds another `pages/index.html`, re-run the release as step 3 says, then run clean again. If it stops with an error after `the bucket holds run <run id>'s build`, run it again: it starts from what the bucket holds then.
   - To undo the delete of a key, wait until step 5 has ended, because lift refuses while the bucket holds a key the build lacks. `grep -n '^"' check.txt` lists the keys with their line numbers in `check.txt`. With the key's line number in place of `<line>`, `account=$(aws sts get-caller-identity --query Account --output text --profile fidant-poc --region us-east-1 2>/dev/null) && bucket=fidant-pages-$account-eu-north-1 && key=$(sed -n '<line>p' check.txt | jq -r .) && marker=$(aws s3api list-object-versions --bucket "$bucket" --prefix="$key" --output json --profile fidant-poc --region eu-north-1 --expected-bucket-owner "$account" 2>/dev/null | jq -r --arg key "$key" '[.DeleteMarkers[]? | select(.Key == $key and .IsLatest)][0].VersionId // empty') && [ -n "$marker" ] && aws s3api delete-object --bucket "$bucket" --key="$key" --version-id "$marker" --query DeleteMarker --output text --profile fidant-poc --region eu-north-1 --expected-bucket-owner "$account" 2>/dev/null` must print `True`. It deletes the key's current delete marker, which makes the version under it current again. Then, in the same terminal, `aws s3api list-object-versions --bucket "$bucket" --prefix="$key" --output json --profile fidant-poc --region eu-north-1 --expected-bucket-owner "$account" 2>/dev/null | jq -r --arg key "$key" '[.DeleteMarkers[]? | select(.Key == $key and .IsLatest)][0].VersionId // "none"'` must print `none`.
5. Lift the stop: `bash docs/runbooks/malicious-release.sh lift <run id> <revert sha>`.
   - It refuses unless step 3's checks pass, the stop is still up, `FidantPages` is not mid-operation and the bucket holds no key the build lacks. A key the build lacks ends it with `lift: the bucket still holds files the build lacks; run clean first`. Then it puts the compact code of `origin/main`'s `apps/infra/edge/site.js`, which is what `FidantPages` deploys, in fidant.se's function, publishes it and checks that the live code is that code. It waits until fidant.se serves the run's front page, and until the distribution has deployed. Where it stops decides what to do:
     - Before the `fidant.se distribution ...` line that follows the publish: nothing was published. Run it again.
     - After that line but before `fidant.se live matches main`, for example with `fidant.se live: the live code is not main's`: run `stop`, then `lift` again.
     - After `fidant.se live matches main`: the stop is lifted, and a second lift refuses with `fidant.se: the stop is not up; run stop again first`. Run these two checks instead: the `served` check of `promote-by-hand.md`, which must print `served`, and the `signals.json` check below, which must print `200`.

     The file `fidant.se-live-<UTC time>.js` that step 1 saved stays in your home folder, as evidence. Lift doesn't need it.
   - It must print:

     ```
     run <run id> is production's newest release, and its web build is here
     fidant.se is still down
     signed in as AWSReservedSSO_<permission set>
     fidant.se distribution <id>
     extras: 0 workers: <m>
     fidant.se function <name>
     fidant.se distribution InProgress
     fidant.se live matches main
     served
     fidant.se deployed after <n> s
     ```

     `served` is the last check of `promote-by-hand.md`, against the edge nearest you. When the distribution had already deployed, the `distribution` line reads `fidant.se distribution already Deployed, so deployed after is not measured` and no `deployed after` line follows.
   - Then `curl -s -o /dev/null -w '%{http_code}\n' https://fidant.se/signals.json` must print `200`.
   - `main`'s `site.js` answers every update check with the unregistering worker before the bucket, at any path, so a browser that still has a bad worker gets it at its next update check, unless the browser answers that check from its HTTP cache (see "What stays exposed"). The workers that step 4 put stay in the bucket too, for a function without that answer, where a 404 would keep the bad worker.
   - Clean also deleted the copy of this release's signed list on fidant.se, so `served-code.yml` reports it missing until the next release. To put it back now, re-run the job `release / copy` of `<run id>`, as steps 2 and 3 of "When the issue says that a signed list is missing" in `served-code.md` say.

## What stays exposed

- A tab that loaded a bad page before the stop keeps running it until it is closed or reloaded.
- A bad worker registered with `updateViaCache: 'all'`, whose script was served cacheable, can be answered from the browser's HTTP cache and outlast the fix by up to 24 hours, with or without the stop.
- A browser with a bad service worker gets one more page from it, and with a worker of that kind, pages for up to those 24 hours. The navigation that starts the browser's update check is still answered by the bad worker, which can read the fragment of a link opened then. The clean page follows when the unregistering worker has taken over. In a local trial in Playwright's Chromium 159, Firefox 159 and WebKit 27.2, it loaded 1–3 seconds after that navigation, with no reload. A tab that never navigates gets no update check and keeps the bad page. With no navigation, the check comes at the next push or other event for the worker once its last check is a day old. Firefox didn't check on every navigation in that trial. Safari deletes a site's service workers after seven days of use without interaction with the site.
- Bad files under `assets/` stay in browsers' caches for up to a year, because the release sends them as `immutable`, but they run only if a page loads them, and after step 5 no page fidant.se serves does.
- The cache rules are in `.github/workflows/release-jobs.yml`, which needs the other maintainer's approval to change. If a bad merge changed them anyway, browsers can keep a bad page for as long as its `max-age` says.
- A bad worker is replaced only while fidant.se runs code that answers its update check with the unregistering worker: the down code, or `main`'s `site.js`, which does so at any path (with `service-worker-allowed: /`, so a worker registered with a wider scope than its script's folder is replaced too) and on every host since FID-928, even for a worker whose script is no key in the bucket, such as one that a bad edge function served itself. While a bad edge function is live, the check gets whatever that function answers.
- These steps don't end AWS sessions that a bad merge took, and don't replace the secrets the server holds: `malicious-commit.md` does.

## Trying it

`try` tries what can be tried without taking fidant.se down. Run it when no incident is going on, after step 0, and tell the other maintainer first, because it trips the same alarms. It stops unless fidant.se's and fidant.org's live functions hold `main`'s code, and its fifth step skips the bucket check when the newest release run's web build is gone, and otherwise stops unless that run released `production`'s tip and ended in success. It doesn't run clean or lift on fidant.se. It writes nothing to the bucket either, so whether your sign-in may put and delete there, and whether a worker's ETag is its MD5, shows only on the first real clean.

In its step 4 it takes fidant.org and www.fidant.org down for real, for a few minutes: they answer with the 503 instead of their redirects to fidant.se, until `fidant.org redirects again`. If the try stops in step 4, it prints `to put fidant.org back: bash docs/runbooks/malicious-release.sh restore fidant.org`. Run that, which must end with `fidant.org redirects again after <n> s` and `fidant.org live restored`. When the try stops in step 3, before `fidant.se DEVELOPMENT restored`, it prints a hint to put fidant.se's `DEVELOPMENT` stage back by running `try` again, and that re-run takes fidant.org down again for a few minutes.

`bash docs/runbooks/malicious-release.sh try 2>&1 | tee try.log`

1. It signs in: `signed in as AWSReservedSSO_<permission set>`.
2. It reads fidant.se's distribution and function, and compares the function's live code with the compact code of `main`'s `site.js`: `fidant.se distribution <id>`, `fidant.se function <name>` and `fidant.se live matches main`.
3. It puts the down code in fidant.se's `DEVELOPMENT` stage, runs `test-function` on the three requests of step 1, checks that fidant.se still answers `/` with 200 and no `x-fidant-down`, and puts the live code back in `DEVELOPMENT`: `down code answers 503 and the worker (compute utilization <n>, for information)`, `fidant.se still serves its pages` and `fidant.se DEVELOPMENT restored`.
4. It takes fidant.org down, the way step 1 takes fidant.se down, then publishes `main`'s code there again: `fidant.org distribution <id>`, `fidant.org function <name>`, `down code answers 503 and the worker (compute utilization <n>, for information)`, `fidant.org distribution InProgress`, `fidant.org down after <n> s`, `fidant.org answers the worker`, `fidant.org deployed after <n> s`, `fidant.org distribution InProgress`, `fidant.org redirects again after <n> s` and `fidant.org live restored`. Each `distribution` line can read `already Deployed, so deployed after is not measured` instead, and then the first publish has no `deployed after` line. The times show roughly how long step 1 takes.
5. It runs `check` on the newest release run on `production`, with the run's own head sha as the revert sha. It prints the gate line `run <id> is production's newest release, and its web build is here`, the list and `extras: <n> workers: <m>`, or `skipped the bucket check: run <id>'s web build has expired` (or `has no web build`). A run that is still going after its build, or that ended red, fails the gate and stops the try.
6. It runs `clean 1`, which must refuse before it writes anything: `clean 1 refused`.

Its last line must be `clean 1 refused`.
