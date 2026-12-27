# 0183: Prove that fidant.se serves the published code

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-35
- Features: hosting, pages

A job on GitHub will compare fidant.se with the public code about every hour and raise an alarm when they differ. Each release will also get a signed list of its files, so that anyone can compare without building our code. `/security` says that the CLI runs no code from fidant.se, and will say what the check shows. This finds a swap that hits everyone if it is still there at the next run, usually within about an hour. It stops none, and it can miss code that is served only briefly, only to some visitors, or by a server that recognises the check. Hashes in the pages, a browser extension and the coming browser standard WAICT wait.

## Context

Files are encrypted in the browser, so no infrastructure can read them as long as fidant.se serves the published code. Whoever can change what fidant.se serves can break that: us, AWS, GitHub, whoever controls our domain, or someone who breaks into any of them (`docs/how-fidant-works.md`, "The served code"). FID-35 asks what we can prove, how a user can check it, and what we promise.

Two parts exist:

- `apps/web/scripts/check-served.ts` builds `production`'s commit and compares every file with what fidant.se answers. It runs only when a person starts it, and it runs our code on their computer.
- Each CLI release has an attestation: a statement, signed through GitHub, of which commit and workflow built the file (0075). The pages have none.

### What was measured on 2026-12-26

**The build is reproducible.** Commit `0f0e211b`, built twice on a Mac and once in a Linux container, gave the same 211 files each time.

**fidant.se served exactly those files.** All 210 public files matched the build, which also means that the release's own build on GitHub gave the same result. The 211th, the root `index.html`, is served at no address. This was one commit, checked once from one place.

**The files don't say which commit is live.** Two commits that differ only in tests build the same pages. The `production` branch says what should be live. A release usually follows within minutes: of the last 60 that succeeded, half took 2 minutes or less and the longest took 16. A release that fails can leave the old pages up.

**What an attestation keeps, and where.** In the one for CLI 0.27.0, Sigstore's public log, which can only be added to, holds a fingerprint of the signed statement and a certificate that names the repository, workflow, commit and run. It doesn't hold the files' names or hashes. That list is in GitHub's store, where anyone can look it up without an account, but [a maintainer can delete it](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/manage-attestations). Anyone who saved a copy can still check it against the log.

**Hashes on the script tags don't cover the app.** This was FID-35's first idea. In Chromium, Firefox and WebKit, a changed file still ran when the app loaded it later, even with `integrity` on the script and preload tags. An import map with hashes blocked it, but only once our `Content-Security-Policy` allowed the map. The map changes whenever a script does, and another workflow deploys the policy, so the two would have to change in step. The header that would make hashes compulsory, `Integrity-Policy`, can leave our pages blank in Safari 26.6 ([WebKit bug 326340](https://bugs.webkit.org/show_bug.cgi?id=326340)).

## Options considered

1. **Leave it as it is.** Free, and the text on `/security` is true. But nobody runs the check regularly, so a swap could last until someone happens to look.
2. **Run the check on a schedule.** It uses what exists. It finds a swap but doesn't prevent one, and it shares GitHub with the build.
3. **Attest every release's files.** Anyone can then compare in seconds without building our code. It says where a file was built, not that it is safe. Finding an attestation proves little: anyone who can run a workflow on a branch here can attest a bad build, so a check must also require the right workflow, branch and commit.
4. **An import map with hashes.** The page, the files and the header come from the same place, so whoever can change one can usually change all. It helps once something outside our site checks the page.
5. **A browser extension**, like Meta's [Code Verify](https://github.com/facebookincubator/meta-code-verify), which covers only Meta's sites. It is the one thing available now that can catch code served to one person. But both people need it, few would install it, it means several stores to keep up with, and its updates are one more thing to trust.
6. **The CLI.** `fidant send`, `submit`, `receive` and `request` run installed code. They fetch two small settings files from fidant.se, but no code. `fidant browser` is different: it hands the file to fidant.se's send page. A new desktop or mobile app would add a window, not a stronger guarantee.
7. **WAICT**, a proposed standard where the browser accepts only files on a list that is in a public log. It needs no install, but it doesn't stop whoever controls our domain or CDN: the site signs itself up and logs its own lists, so the bad code, or the site's opt-out, must be logged first, but it isn't refused. A first visit is unprotected unless the browser ships with the site on a list ([draft](https://github.com/waict-wg/waict-integrity-spec/blob/main/waict-integrity.md)). Only [Firefox Nightly](https://hacks.mozilla.org/2026/05/trustworthy-javascript-for-the-open-web/) has it, as a prototype that is off by default.

What each would do, by where the bad code comes in:

| Where it goes wrong                      | Hourly check                                                                                    | Attestation                   | Extension                      | WAICT                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------------ | ------------------------------------------------------------------ |
| **CDN, bucket or domain**, for everyone  | Found if still there at the next run, unless it spots the checker                               | Nothing alone                 | Caught                         | The code, or an opt-out, must be logged first, after a first visit |
| **Our repository**: bad code is merged   | Not seen, but the code is public                                                                | Records the commit            | Not caught                     | Not stopped, but logged                                            |
| **Our CI** changes the build             | Found, unless a bad npm package is in both builds                                               | Not seen: it signs the result | Not caught if it trusts the CI | Not stopped, but logged                                            |
| **Us**, on purpose                       | Found, unless we also switch off the check and its alarm. Others can still compare              | Nothing alone                 | Caught, unless we publish it   | The code, or an opt-out, must be logged first, after a first visit |
| **One person only**, by any of them      | Not seen                                                                                        | Not seen                      | Caught, if they have it        | The code, or an opt-out, must be logged first, after a first visit |
| **The check itself** is changed or stops | Needs an approval and an outside alarm (step 3), but a repository admin can bypass the approval | Others can still compare      | Not affected                   | Not affected                                                       |

"One person only" is the gap that matters most. Nothing on our own site closes it, because the page that would do the checking comes from the same place as the page to be checked.

## Decision

Do options 2 and 3, tell people about the CLI (6), and wait with 4, 5 and 7. David accepted this on 2026-12-26.

### Steps

The steps come in three pull requests: FID-999 (step 1), FID-1000 (steps 2 and 3) and FID-1001 (steps 4 and 5). An agent can write all of them. All but step 1 touch files that need a maintainer's approval.

1. **Say on `/security` that the CLI runs no code from fidant.se.** Name `send`, `submit`, `receive` and `request`, and leave out `fidant browser`. True today.
2. **Make the check fit to run alone.** On a difference it waits for a release in progress, at most 30 minutes, and then raises the alarm. It also compares the security headers. The comparison moves to `.github/scripts/`, because a change in `apps/web/scripts/` needs no maintainer's approval.
3. **Run it about every hour on GitHub.**
   - One job builds `production`. Another, which installs nothing, compares, with the script from `main`. So a bad npm package can't switch the comparison off. Neither has a secret or can write anything.
   - A third job opens an issue on a difference or a failure, as in 0169.
   - A check that has stopped must not look like one that passes. Anyone with write access can disable the workflow, and GitHub [disables schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows) after 60 days without activity. So `/security` links to the public list of runs, which shows the last good one, and an alarm outside GitHub, for example in our AWS account, goes off after 3 hours without a good run.
   - Before it counts as working, a build changed on purpose and a disabled workflow must each raise their alarm.
4. **Attest the pages in the release.** A job of its own signs one list with the path and hash of every file (211 today; [the limit](https://github.com/actions/attest#attestation-limits) is 1,024). Before it signs, it checks that the files are the ones the build job made, as `cli-release.yml` does. It runs none of our code and can't use the release's AWS role. A copy of each list is published outside GitHub's attestation store.
5. **Let the check use the attestation instead of a build.** It passes only when one attestation covers every served file, each at its own path. That attestation must come from `release-jobs.yml`, for the `production` branch at its newest commit, on GitHub's own runners. Otherwise an old release, a mix of several, or a build from another branch would pass. The hourly job also runs this, beside its own build, so a missing attestation raises the alarm.

### Note, 2026-12-26: what FID-1000 built, and what goes back to David

- **Built:** step 2, and of step 3 the workflow `.github/workflows/served-code.yml` and its public issue. The script is now `.github/scripts/check-served.ts`. **Not built:** the alarm for a check that has stopped, and the text about the check on `/security`.
- **GitHub starts schedules late.** Here, `nightly.yml` started a median of 8.5 hours late over 30 runs (0.9 to 22.3 hours), and `lighthouse.yml` a median of 10.5 hours. We also read the last 100 scheduled runs of each of 35 public repositories that ask for a run every hour, at minute 17 as we do. In 28 the median gap between runs was 7.5 to 8.3 hours, and 6 ran hourly. No hourly schedule had run in our repository yet, so our own rate is not known, and "about every hour" and "3 hours" in this record may be untrue.
- **So the workflow also runs on each push to `production`**, and compares once the release has ended or after 30 minutes. We measure how often the schedule runs. How often the check should run, the alarm's limit and the sentence on `/security` then go back to David.
- **A correction to step 3 and the table above.** A bad npm package can't change the script that compares. But it runs in the build, so it can make a build that matches whatever fidant.se serves, for example by copying the live site, and the check then passes. Wherever the table says that the hourly check finds a change, that holds only without such a package.
- **When `production` moves on during a run** and its build no longer matches, the run ends red but opens no issue, as a refused release does in 0169. The push that moved it starts a new run.

### Note, 2026-12-26: what FID-1001 built, and what is still open

- **Built:** steps 4 and 5, and the sentence of the "Step 5" row on `/security`. The jobs `attest` and `copy` are in `.github/workflows/release-jobs.yml`, the check is `node .github/scripts/check-served.ts --attested`, and the job `attested` in `served-code.yml` runs it beside the build.
- **The release doesn't need either job.** No job of the release waits for them, and a failure in one doesn't turn the run red. But the next release waits until the whole run has ended, so `attest` stops after 12 minutes at most and `copy` after 10.
- **The copy is at `https://fidant.se/attestations/<commit>.json`**, in the pages' bucket. It needed no new right and no stored secret: the job `copy` signs in as `fidant-release`, which can already write there and can delete nothing, and the bucket keeps every version. Someone who can only delete at GitHub can't reach it. An AWS administrator or an infra deploy job can still delete both the file and its versions. A bad release can overwrite a list, which leaves the old version.
- **What else was looked at for the copy.** A branch, a tag or a GitHub Release here needs `contents: write`, which also lets a job push code, and stays with GitHub. An issue or a workflow artifact stays with GitHub too, and an artifact ends after 90 days at most. Sigstore's log keeps only the fingerprint. A bucket of its own with S3 Object Lock, which not even an AWS administrator could empty before a set date, is the strongest, and needs a new bucket and role that a maintainer deploys.
- **The check wants the list in both places**, so that a deletion in one is seen while that release is the newest. It reports a list missing in one place, no list that can be verified, and a difference apart. Without any list it says that it can't tell, because a swapped site can look like this too. It never asks GitHub by what fidant.se answered, because a swapped site chooses that. It asks by a page on the verified copy or, without one, by the checkout's `robots.txt`, which nearly every release shares. That finds the newest release's list because GitHub gives the newest attestations first: its documentation doesn't say so, but 300 of one file in `actions/attest-build-provenance` came in that order on 2026-12-26.
- **Nobody needs a GitHub account to check.** GitHub answers a search by a file's hash without a sign-in, 60 requests an hour from one address, and `gh attestation verify --bundle` checks a saved list without one. Both were tried on 2026-12-26 with the attestation of CLI 0.27.0. `gh` and the script each refuse a wrong branch, commit, workflow or a self-hosted runner. Its refusal of a self-hosted runner was tried with another project's attestation of 990 files.
- **It amends 0023:** where 0023 says that the release job signs in as `fidant-release`, read that the job `copy` does too.
- **Clean (0154) deletes the copies with the other leftovers**, because an exception for them would let a bad release leave a file of its own there. The bucket keeps their versions and GitHub its lists, and a re-run of the release's `copy` job puts its copy back.
- **Merge it alone, while `production` is at `main`'s tip:** `git fetch origin && [ "$(git rev-parse refs/remotes/origin/main)" = "$(git rev-parse refs/remotes/origin/production)" ] && gh pr merge --merge <number>`. When it merges nothing because the two differ, wait for the newest `promote.yml` run and run it again. `release.yml` runs as the promoted commit has it, but `release-jobs.yml` as `main` has it. A commit without the new `attestations: write` in `release.yml` that is promoted after this merge can't start its release, and no issue says so. The release of this merge or a later one then puts it right.
- **Still open:** the open points of FID-1000's note above.

### Note, 2026-12-26: the first signed list, and why this is Accepted

A maintainer ran both "Check after the first merge" sections of `docs/runbooks/served-code.md` after the release of commit `3b7cbc5e`, the first with the jobs `attest` and `copy`.

- **The list is good.** It has 212 files. fidant.se answered with 211 of them exactly as signed, and the 212th, the root `index.html`, is served at no address. `gh attestation verify` accepts the list for `production` and refuses it for `main`.
- **A page that differs raises the alarm.** With `/robots.txt` changed in the build, the check ended red and opened the public issue.
- **A missing list raises the alarm.** With the copy on fidant.se hidden from the check, it ended red and the issue said that only one of the two places has the list.
- **What is not built** is the alarm for a check that has stopped, and the text about the check on `/security`. FID-1000 measures how often GitHub starts the schedule first. A new record then settles how often the check runs and the alarm's limit, and amends this one.

### What we could say on `/security`

| After  | True to say                                                                                                                                                                                                                                                                                           | Still not true                                                                          |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Today  | "You can check from your own computer that fidant.se answers with the public code."                                                                                                                                                                                                                   | That anyone does so regularly                                                           |
| Step 1 | "`fidant send`, `submit`, `receive` and `request` run code installed on your computer, not code from our site. If both of you use them, the encryption doesn't depend on what fidant.se serves."                                                                                                      | That the CLI's code is safe. It is ours too, and comes through GitHub, Homebrew and npm |
| Step 3 | "About every hour, a job on GitHub compares what fidant.se serves with a build of the public code, and opens a public issue if they differ. See when it last passed. It can miss code that is served only briefly between two runs, only to some visitors, or by a server that recognises the check." | "Always", "guaranteed" or "verified"                                                    |
| Step 5 | "Our releases normally come with a signed list of their files, and a public log that we can't change holds each list's fingerprint. You can compare what fidant.se serves with the list without building our code. Some releases may lack a list."                                                    | That every release has one, or that your browser checks this for you                    |

The sentence "browsers can't yet check that what they got matches it" stays after every step.

### Questions for the maintainers

Each was answered as recommended.

1. **Is it enough to find a swap afterwards, and to say plainly that one aimed at a single person goes unseen?** Recommended: yes. Nothing available today does better for people who install nothing.
2. **Where does the check run?** On GitHub alone it is simple, but a break-in at GitHub can fool both the build and the check, and its requests are easy to recognise. Running it from several networks as well, with requests like a browser's, narrows both gaps but is more to run. Recommended: GitHub first, then decide on a second place once it has run for a month.
3. **Is the alarm public?** Recommended: yes, a public issue, since the run's log is public anyway. `SECURITY.md` asks others to report privately, so this is an exception for our own job.
4. **Do we use Sigstore's log, and where do we keep the lists?** The log keeps the fingerprint, commit and time for good. The list itself is at GitHub, and we can delete it there. Recommended: Sigstore, as for the CLI, with a published copy of every list. Signed GitHub Releases would need a key or another release process.
5. **Does a release wait for its attestation?** If it doesn't, some releases may lack one, and the hourly check notices only for the release that is live when it runs. If it does, an outage at Sigstore or GitHub's store holds up an urgent fix, unless a maintainer can override the wait. Recommended: don't wait at first. Waiting with a manual override is the stricter choice.
6. **Do we recommend the CLI on `/security` to those who need the most?** Recommended: yes, and only when both people use it.
7. **When do we look at the extension, WAICT and the import map again?** Recommended: when WAICT is on by default in one stable browser, or when a customer asks and would install an extension.
8. **Who acts on the alarm, how fast, and with which stop?** `docs/runbooks/malicious-release.md` takes the pages down within minutes, but only a maintainer signed in to AWS can run it, and it doesn't help if the attacker controls the CDN or the domain. Recommended: whoever sees the alarm first runs it, unless a release explains the difference. Agree on a response time that also holds at night and on weekends.

## Consequences

- A visitor can get bad code for an hour or more before the alarm, because the check waits for releases and GitHub can delay or drop a scheduled run. A browser can keep a bad `/assets/` file for up to a year.
- A server that recognises the check can give it the right files.
- Files that older releases left in the bucket, and the signaling server's image, are still not checked.
- The public log gets an entry for each attested release. It holds nothing about visitors.
- No monthly cost is expected for the job or the attestations: GitHub's standard runners are [free for public repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions). The alarm outside GitHub was not priced.
- Not tested: how an import map behaves in Safari itself.
