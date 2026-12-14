# Taking a bad release off fidant.se

Follow these steps when fidant.se serves a release that no maintainer can explain, for example after a key of the App `fidant-agent` leaked (`agent-app.md`). `docs/decisions/0154-take-a-bad-release-off-fidant-se.md` weighs the ways to do it. A revert alone is slow, and a release deletes no file from the pages bucket, so a file the bad release added stays reachable after the revert, and a service worker it registered can go on running in visitors' browsers. So the steps stop fidant.se at its edge function at once, revert as usual, delete what the revert's build lacks, and lift the stop. `docs/runbooks/malicious-release.sh` runs steps 1 and 3 to 5.

Run every command from the root of a clone of the repository, in your own terminal, not in a Claude Code session: a session's `gh` acts as the App, whose installation step 1 of "If a key leaks" in `agent-app.md` suspends. The script hides every `aws` error, because an access error names the account, so a failure prints only the script's own line about the part that failed. No step has run against AWS yet. "Trying it" below says how to try the parts that can be tried without taking fidant.se down.

0. Before you start:
   - Tell the other maintainer. Steps 1 and 5 put code in fidant.se's CloudFront function with `update-function`, which trips the alarm "Fidant AWS code or box created" (`apps/infra/src/watch.ts`), and the alarm emails the topic's subscribers (`fidant-watch.md`).
   - Sign in with `aws sso login --sso-session fidant`. The script uses the profile `fidant-poc` and stops unless it is a maintainer's own sign-in. Once signed in, it prints `signed in as AWSReservedSSO_<permission set>`.
   - The machine needs AWS CLI v2, `gh` signed in as you, Node 26, openssl, jq and curl 7.84 or later, which has `%header{}`. `node -v | grep -q '^v26\.' && aws --version 2>&1 | grep -q '^aws-cli/2\.' && jq --version >/dev/null && openssl version >/dev/null && curl -V | awk 'NR == 1 { split($2, v, "."); exit !(v[1] > 7 || (v[1] == 7 && v[2] >= 84)) }' && gh run list --repo fidant-labs/fidant --workflow release.yml --limit 1 --json databaseId --jq length` must print `1`.
   - Check out `main`'s tip: `git fetch origin && git switch --detach refs/remotes/origin/main`. Step 5 and `try` build the edge code from `origin/main`: they run its `apps/infra/src/edge-code.ts` with Node and publish what it makes of `apps/infra/edge/site.js`. `git log -5 --format='%h %an %s' refs/remotes/origin/main -- docs/runbooks/malicious-release.sh apps/infra/edge apps/infra/src/edge-code.ts` lists the last changes to the script and that code, and a maintainer must be able to explain every line.
1. Stop fidant.se: `bash docs/runbooks/malicious-release.sh stop`.
   - It reads the fidant.se distribution's ID from `FidantPages`'s output `SiteDistributionId` and its function's name from the distribution, and saves the function's live code to a file. It puts the down code in the function's `DEVELOPMENT` stage, which serves nothing, and runs `test-function` on `/`, `/signals.json` and a worker's update check of `/sw.js`. Only when the first two get 503 and the third gets the worker does it publish. Then it waits until fidant.se answers `503 1` from the edge nearest you, and until the distribution has deployed the code to every edge. It needs nothing from GitHub, so it works while Actions is off.
   - It refuses while `FidantPages` is mid-operation, because that stack's deploy can publish over the stop: `FidantPages: it is <status>, and its deploy can publish over this; run this again once it has settled`. Any error before `down code answers 503 and the worker` leaves fidant.se as it was, since nothing is published until the test passes.
   - It must print, in this order:

     ```
     signed in as AWSReservedSSO_<permission set>
     fidant.se distribution <id>
     fidant.se function <name>
     saved fidant.se's live code in <folder>/fidant.se-live.js
     down code answers 503 and the worker (compute <n>)
     fidant.se down after <n> s
     fidant.se answers the worker
     fidant.se deployed after <n> s
     ```

     `down after` is the time until the edge nearest you served the stop, and `deployed after` the time until every edge did. Nobody has measured them on fidant.se yet. Keep the saved file: it is the code fidant.se ran before the stop.
   - From any machine, `curl -s -o /dev/null -w '%{http_code} %header{x-fidant-down}\n' https://fidant.se/` must print `503 1`, and so must the same command for `https://fidant.se/signals.json`.
   - The down code answers every request to fidant.se itself, before the cache and the bucket, so no invalidation is needed. Every path, the link pages under `/r/` and `/s/` included, gets a 503 with `cache-control: no-store`, `strict-transport-security` and `x-fidant-down: 1`, and two lines of plain text: "fidant.se is down while we fix a problem." and "fidant.se är nere medan vi åtgärdar ett problem.". `bash docs/runbooks/malicious-release.sh down-code` prints the code.
   - The 503 on `/signals.json` stops the CLI, which reads it when it starts, unless `--signaling` names a server. The CLI's floor in `/cli.json` fails open.
   - A request with the header `Service-Worker: script`, which a browser sends when it checks a service worker for an update, gets 200 and a worker that unregisters itself, as `text/javascript`, at any path. That worker replaces the bad one, deletes the origin's caches, unregisters itself and navigates its pages again, which then get the 503.
   - The stop holds across releases, which can't change the function, until step 5 or until a `FidantPages` deploy changes the function, which publishes `main`'s code. So while it is up, merge nothing that changes `apps/infra/edge/` or `apps/infra/src/edge-code.ts`.
2. Revert the bad merges and let the revert release, as usual. When a key of the App leaked, that is step 7 of "If a key leaks" in `agent-app.md`, after its steps 1 to 6. Otherwise it is one pull request that reverts them (`AGENTS.md`, Releasing). `promote.yml` promotes the merge, or `promote-by-hand.md` says how. If the release ends red, `release-failures.md` says what to do. The release uploads the revert's build and invalidates `/*` while the stop is up, so visitors still get the 503, and the `served` check of `promote-by-hand.md` can't pass until step 5.
   - After `git fetch origin`, `gh run list --repo fidant-labs/fidant --workflow release.yml --branch production --limit 1 --json databaseId,headSha,conclusion --jq '.[0] | [.databaseId,.headSha,.conclusion] | @tsv'` must print the run's ID, the sha that `git rev-parse refs/remotes/origin/production` prints and `success`, separated by tabs. Steps 3 to 5 take that ID as `<run id>` and refuse any other run.
   - Steps 3 to 5 download the run's `web` build, the exact files it uploaded, which GitHub keeps for one day.
3. Check the bucket, which writes nothing: `bash docs/runbooks/malicious-release.sh check <run id> 2>&1 | tee check.txt`.
   - It refuses unless the run is the newest release run on `production`, released `production`'s tip and ended in success, and its `web` build downloads. Then it lists every key in the bucket and prints each key the build lacks, as a JSON string on a line of its own, and then the counts. A key that holds a byte-identical copy of the unregistering worker is not listed and counts under `workers`.
   - It must print:

     ```
     run <run id> is production's newest release, and its web build is here
     signed in as AWSReservedSSO_<permission set>
     "<key>"
     ...
     extras: <n> workers: <m>
     ```

   - The list holds the files the bad release added and the assets of every earlier release. A `.js` key outside `assets/` is a script that a bad page could have registered as a service worker for every page: step 4 puts the worker there instead of deleting it. Keep `check.txt` for step 4's undo.
   - When it prints `release run: could not download run <run id>'s web build, which is kept one day; re-run that release as the runbook says, then this`, re-run all jobs of the run with `gh run rerun <run id> --repo fidant-labs/fidant`. The re-run builds the same commit again, uploads that build and invalidates `/*`, behind the stop. Once `gh run view <run id> --repo fidant-labs/fidant --json status,conclusion --jq '.status + " " + .conclusion'` prints `completed success`, run check again.
4. Clean the bucket: `bash docs/runbooks/malicious-release.sh clean <run id>`. While it runs, merge nothing to `main` and start no release run or re-run: a release that uploads after clean has listed the bucket can lose the new keys it uploaded, because clean deletes every key the run's build lacks.
   - It writes nothing unless step 3's checks pass, `FidantPages` is not mid-operation, the bucket holds every file of the build, and its `pages/index.html`, which fidant.se serves at `/`, equals the build's. Then it puts the unregistering worker at each key the build lacks that ends in `.js` outside `assets/`, with the release's cache rule for files outside `assets/`. It deletes every other key the build lacks, in batches of up to 1,000, invalidates `/*` on the fidant.se distribution, waits until that completes and lists the bucket again.
   - It must print:

     ```
     run <run id> is production's newest release, and its web build is here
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
   - To undo the delete of a key, wait until step 5 has ended, because lift refuses while the bucket holds a key the build lacks. Then, with the key from `check.txt`, without its quotes, in place of `<key>`, `account=$(aws sts get-caller-identity --query Account --output text --profile fidant-poc --region us-east-1) && bucket=fidant-pages-$account-eu-north-1 && key='<key>' && marker=$(aws s3api list-object-versions --bucket "$bucket" --prefix "$key" --query "DeleteMarkers[?Key=='$key' && IsLatest].VersionId | [0]" --output text --profile fidant-poc --region eu-north-1 --expected-bucket-owner "$account") && [ "$marker" != None ] && aws s3api delete-object --bucket "$bucket" --key "$key" --version-id "$marker" --query DeleteMarker --output text --profile fidant-poc --region eu-north-1 --expected-bucket-owner "$account"` must print `True`. It deletes the key's current delete marker, which makes the version under it current again. Then, in the same terminal, `aws s3api list-object-versions --bucket "$bucket" --prefix "$key" --query "DeleteMarkers[?Key=='$key' && IsLatest].VersionId | [0]" --output text --profile fidant-poc --region eu-north-1 --expected-bucket-owner "$account"` must print `None`.
5. Lift the stop: `bash docs/runbooks/malicious-release.sh lift <run id>`.
   - It refuses unless step 3's checks pass, `FidantPages` is not mid-operation and the bucket holds no key the build lacks. A key the build lacks ends it with `lift: the bucket still holds files the build lacks; run clean first`. Then it puts the compact code of `origin/main`'s `apps/infra/edge/site.js`, which is what `FidantPages` deploys, in fidant.se's function, publishes it and checks that the live code is that code. It waits until fidant.se serves the run's front page, and until the distribution has deployed.
   - It must print:

     ```
     run <run id> is production's newest release, and its web build is here
     signed in as AWSReservedSSO_<permission set>
     fidant.se distribution <id>
     extras: 0 workers: <m>
     fidant.se function <name>
     fidant.se live matches main
     served
     fidant.se deployed after <n> s
     ```

     `served` is the last check of `promote-by-hand.md`, against the edge nearest you.
   - Then `curl -s -o /dev/null -w '%{http_code}\n' https://fidant.se/signals.json` must print `200`.
   - The workers that step 4 put stay in the bucket, so a browser that still has a bad worker gets the unregistering worker at its next update check. A 404 there would keep the bad worker.

## What stays exposed

- A tab that loaded a bad page before the stop keeps running it until it is closed or reloaded.
- A browser with a bad service worker gets one more page from it. The navigation that starts the browser's update check is still answered by the bad worker, which can read the fragment of a link opened then. The clean page follows when the unregistering worker has taken over. In a local trial in Playwright's Chromium 159, Firefox 159 and WebKit 27.2, it loaded 1–3 seconds after that navigation, with no reload. A tab that never navigates gets no update check and keeps the bad page. With no navigation, the check comes at the next push or other event for the worker once its last check is a day old. Firefox didn't check on every navigation in that trial. Safari deletes a site's service workers after seven days of use without interaction with the site.
- Bad files under `assets/` stay in browsers' caches for up to a year, because the release sends them as `immutable`, but they run only if a page loads them, and after step 5 no page fidant.se serves does.
- The cache rules are in `.github/workflows/release-jobs.yml`, which needs the other maintainer's approval to change. If a bad merge changed them anyway, browsers can keep a bad page for as long as its `max-age` says.
- These steps don't end AWS sessions that a bad merge took, and don't replace the secrets the server holds. No runbook covers them yet (FID-878).

## Trying it

`try` tries what can be tried without taking fidant.se down. Run it when no incident is going on, after step 0, and tell the other maintainer first, because it trips the same alarm. It stops unless fidant.se's and fidant.org's live functions hold `main`'s code, and its fifth step stops unless the newest release run on `production` released `production`'s tip and ended in success. It doesn't run clean or lift on fidant.se. It writes nothing to the bucket either, so whether your sign-in may put and delete there, and whether a worker's ETag is its MD5, shows only on the first real clean.

`bash docs/runbooks/malicious-release.sh try 2>&1 | tee try.log`

1. It signs in: `signed in as AWSReservedSSO_<permission set>`.
2. It reads fidant.se's distribution and function, and compares the function's live code with the compact code of `main`'s `site.js`: `fidant.se distribution <id>`, `fidant.se function <name>` and `fidant.se live matches main`.
3. It puts the down code in fidant.se's `DEVELOPMENT` stage, runs `test-function` on the three requests of step 1, checks that fidant.se still answers `/` with 200 and no `x-fidant-down`, and puts the live code back in `DEVELOPMENT`: `down code answers 503 and the worker (compute <n>)`, `fidant.se still serves its pages` and `fidant.se DEVELOPMENT restored`.
4. It takes fidant.org down for real, the way step 1 takes fidant.se down, then publishes `main`'s code there again: `fidant.org distribution <id>`, `fidant.org function <name>`, `down code answers 503 and the worker (compute <n>)`, `fidant.org down after <n> s`, `fidant.org answers the worker`, `fidant.org deployed after <n> s`, `fidant.org redirects again after <n> s` and `fidant.org live restored`. For a few minutes, from the publish until `redirects again`, fidant.org and www.fidant.org answer with the 503 instead of their redirects to fidant.se. The times show roughly how long step 1 takes. If the try stops in this step, it prints `to put fidant.org back: bash docs/runbooks/malicious-release.sh restore fidant.org`. Run that, which must end with `fidant.org redirects again after <n> s` and `fidant.org live restored`.
5. It runs `check` on the newest release run on `production` and prints its list and `extras: <n> workers: <m>`, or `skipped the bucket check: run <id>'s web build is over a day old` (or `has no web build`, for a run that is still going or failed before its build).
6. It runs `clean 1`, which must refuse before it writes anything: `clean 1 refused`.

Its last line must be `clean 1 refused`.
