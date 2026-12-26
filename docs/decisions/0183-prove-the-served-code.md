# 0183: Prove that fidant.se serves the published code

- Status: Proposed
- Date: 2026-12-26
- Linear: FID-35
- Features: hosting, pages

## Context

Files are encrypted in the browser, so no infrastructure can read them as long as fidant.se serves the published code. Whoever can change what fidant.se serves can change that: us, AWS, GitHub, or someone who breaks into any of them (`docs/how-fidant-works.md`, "The served code"). FID-35 asks what we can prove, how a user can check it, and what we promise.

Three parts exist already:

- `apps/web/scripts/check-served.ts` (FID-265) builds `production`'s commit and compares every built file with what fidant.se answers. It runs only when a person starts it, and it runs our code on their computer.
- The release builds with an exact Node and a pnpm checked against a committed hash (FID-575).
- Each CLI release is attested: GitHub signs which commit and workflow built the file, and the statement goes into Sigstore's public log (0075). The pages have no such statement.

### What was measured on 2026-12-26

**The build is reproducible.** Commit `0f0e211b` was built three times from clean clones, the way the release's `web` job does: twice on a Mac (arm64, Node 26.13.1) in folders with different names, and once in a Linux container (arm64, Node 26.15.1). All 211 files had the same SHA-256 in all three.

**fidant.se served exactly those files.** Between 00:48 and 00:50 UTC, 210 of 210 public files matched, status included. The 211th, the root `index.html`, is served at no address. The release built its copy on GitHub's Linux runner with Node 26.15.0, so the match also covers a fourth environment. This was one commit, from one place, with a client that said it was `Mozilla/5.0`.

**Which commit is live.** It came from `git ls-remote https://github.com/fidant-labs/fidant refs/heads/production`, and the match confirmed it. An outsider can do the same, but the branch says what should be live: a release takes about 2 minutes after the branch moves (the last three runs), and one that fails leaves the old pages up. GitHub's public list of `release.yml` runs, readable without an account, shows whether the release ended. The site itself names no commit. With an attestation the served bytes would: GitHub answers, without an account, which commit built a file with a given SHA-256. That lookup worked for the CLI's 0.27.0 file and gave 404 for our start page.

**What browsers can enforce.** Three ways of naming a module's hash were tried on a local page, with the right file and with a changed one, in the engines Playwright ships (Chromium 161, Firefox 162, WebKit 27.2, which is not Safari itself). All three engines gave the same results:

| How the hash is named                                                     | A changed chunk loaded through `import()`      |
| ------------------------------------------------------------------------- | ---------------------------------------------- |
| `integrity` on the entry's script tag only                                | runs                                           |
| `integrity` on a `modulepreload` link, then `import()`                    | runs                                           |
| `integrity` in an import map, under our present `Content-Security-Policy` | runs, because the policy blocks the inline map |
| The same map, with its hash added to the policy                           | is blocked                                     |

So `integrity` on the script and style tags, the first idea in FID-35, does not cover the app: the hash of a page's HTML would vouch for the entry script and not for the chunks it loads. Only an import map does. Its support in stable browsers, from [MDN's data](https://github.com/mdn/browser-compat-data/blob/main/html/elements/script.json), is Chrome 127, Firefox 138 and Safari 18.

- `Integrity-Policy`, a header that refuses scripts without a hash, is in Chrome 138, Firefox 145 and, in part, Safari 26: [WebKit bug 326340](https://bugs.webkit.org/show_bug.cgi?id=326340), open, says Safari 26.6 blocks modules even when the import map has their hash. That would leave our pages blank. WebKit 27.2 ran them in the local test. No stable browser covers style sheets by default ([MDN's data](https://github.com/mdn/browser-compat-data/blob/main/http/headers/Integrity-Policy.json)).
- WAICT is a proposed standard in which the browser itself checks every file of a site against a manifest in a public log. Mozilla has [an early prototype in Firefox Nightly](https://hacks.mozilla.org/2026/05/trustworthy-javascript-for-the-open-web/), behind a setting that is [off by default](https://bugzilla.mozilla.org/show_bug.cgi?id=2017652). Both [drafts](https://github.com/waict-wg) still change. No statement from Chrome or Safari turned up.

**What an import map costs.** The build has 34 module chunks. The map is 2,949 bytes in each page. With `integrity` on the tags too, the start page's HTML grows from 4,989 to 6,690 bytes compressed, and a receive page's from 1,089 to 2,779. The larger cost is the release: the map changes whenever a chunk does, and its hash must be in the header that `apps/infra/edge/site.js` sends, which another workflow deploys. The two would have to change together, and accept the old and the new map during a release.

## Options considered

What a check can show depends on where the bad code comes in. "Check" is a comparison of fidant.se with the public commit, run on a schedule. "Log" is an attestation of every release. "Browser" is an extension or WAICT, which checks in the visitor's own browser.

| Where it goes wrong                                 | Check                                                                                                                                     | Log                                                         | Browser                                          |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------ |
| **The CDN, the bucket or our domain**, for everyone | Seen at the next run, after some visitors got it, unless the attacker recognises the checker and gives it the right files                 | Alone, nothing. It makes the check possible without a build | Stopped                                          |
| **Our repository**: bad code is merged              | Not seen: fidant.se then serves the published code. The bad code is public, and stays in the history for anyone to find                   | Records when it was released                                | Not stopped, for the same reason                 |
| **Our CI**: the release job changes the build       | Seen when the check builds for itself. A bad npm package that our lockfile names gives both builds the same bad code, so that is not seen | Not seen: it signs what the job built                       | Not stopped if the job's own manifest is trusted |
| **Us**, on purpose                                  | We must publish the code or be seen, if we serve it to everyone                                                                           | A record we can't take back                                 | We must publish the code first                   |
| **One person only**, by any of them                 | Not seen                                                                                                                                  | Not seen                                                    | Stopped, for someone who has it                  |

The last row is the gap that matters most, and nothing we can put on our own site closes it: the page that would do the checking comes from the same place as the page to be checked.

1. **Leave it as it is.** Free, and the text on `/security` is true. But nobody runs the check, so a swap for everyone could last until someone happens to look.
2. **Run `check-served` on a schedule.** Uses what exists, and needs no manifest because the build is reproducible. It finds a swap, it doesn't prevent one. On GitHub it shares nothing with AWS, but it does share GitHub with the build. GitHub's scheduled runs can be [late or dropped](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows).
3. **Attest every release's files.** Anyone can then check in seconds without building or running our code, and can learn the live commit from the served bytes. We already do this for the CLI. One attestation holds [up to 1,024 files](https://github.com/actions/attest), and we have 211. It says where a file was built, not that it is safe. The alternative, a signed list in GitHub Releases, needs a key or another release process, and we could delete it later. Sigstore's log can only be added to.
4. **An import map with hashes, and `Integrity-Policy`.** Every chunk is then tied to the page's HTML. But the HTML, the chunks and the header come from the same place, so whoever can change one can usually change all. Alone it only helps when a chunk is changed and the page isn't, for example one kept in a browser's cache for a year. It is useful once something outside our site checks the HTML.
5. **A browser extension**, like Meta's [Code Verify](https://github.com/facebookincubator/meta-code-verify), which covers only Meta's own sites. It is the one thing available now that can catch code served to one person. But both ends of a transfer need it, few would install it, and its update channel is one more party to trust. Only [Firefox](https://developer.mozilla.org/docs/Mozilla/Add-ons/WebExtensions/API/webRequest/filterResponseData) lets an extension read the bytes a page received. It also means four stores to keep up with, and WAICT would replace it.
6. **A desktop or mobile app.** Installed code doesn't change on each visit, and everyone gets the same file. The CLI is this already: it sends and receives without running anything from fidant.se, and its file is attested. A new app would add a window, not a stronger guarantee.
7. **WAICT.** The right end state, and the only one that protects people who install nothing. It can't be relied on yet.

## Decision

Proposed, for the two maintainers to decide. Do options 2 and 3, tell people about the CLI (option 6), and wait with 4, 5 and 7. This finds most swaps for everyone within about an hour and gives every release a public record. It doesn't stop a swap, and it doesn't see one aimed at a single person.

FID-35 leaned towards hashes on the tags and a manifest first. The measurements change the order: the tags don't cover the chunks, and the check needs no manifest, because the build is reproducible.

### Steps

Each step is one pull request and is useful alone. An agent can write all of them. "Maintainer" means that it touches files that need a maintainer's approval (`AGENTS.md`, Merging).

1. **Say on `/security` that the CLI doesn't run code from fidant.se** (agent). True today. English and Swedish.
2. **Make `check-served` fit to run alone** (agent, `apps/web/scripts/` and `docs/how-fidant-works.md`). On a difference it waits for a release in progress and tries again, so that a normal release raises no alarm: `production` moved 40 times on 23 December. It also compares the security headers with `apps/infra/edge/site.js`, which it doesn't do today.
3. **Run it every hour on GitHub** (maintainer, a new workflow). It checks out `production`, has no secrets and only `contents: read`, and builds for itself, so it is a second build beside the release's. A separate job opens an issue when it fails, as in 0169. Before it counts as working, a run against a build changed on purpose must fail.
4. **Attest the pages in the release** (maintainer, `release.yml`, `release-jobs.yml` and the test that lets only `cli-release.yml` write attestations). A job of its own signs the SHA-256 of every file in the `web` artifact with `actions/attest`, as `cli-release.yml` does for the CLI. It checks out nothing and names no GitHub environment, so its token can't take the release's AWS role, which trusts only the environment `app`.
5. **Let `check-served` compare with the attestation instead of a build** (agent). Someone who doesn't want to run a build of our code can then check in seconds, and the command names the commit that is live.

### What we could say on `/security`

| After  | True to say                                                                                                                                                                       | Still not true                                                                              |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Today  | "You can check from your own computer that fidant.se answers with the public code."                                                                                               | That anyone does so regularly                                                               |
| Step 1 | "The CLI runs code installed on your computer, not code from our site. If both of you use it, the encryption doesn't depend on what fidant.se serves."                            | That the CLI's code is safe. It is our code too, and comes through GitHub, Homebrew and npm |
| Step 3 | "Every hour, a job on GitHub compares what fidant.se serves with a build of the public code, and opens a public issue if they differ. It can't see code sent to one person only." | "Always", "guaranteed" or "verified"                                                        |
| Step 5 | "Every release is recorded in a public log that we can't change. You can compare what fidant.se serves with it without building our code."                                        | That your browser checks this for you                                                       |

The sentence "browsers can't yet check that what they got matches it" stays on the page after every step.

### Cost

No monthly cost is expected. Standard GitHub runners are [free for public repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions), and the attestations use the same public service as the CLI's releases. The hourly check fetches at most 4.9 GB and about 151,000 files a month, which would fit even in CloudFront's [free plan](https://aws.amazon.com/cloudfront/pricing/) (100 GB, 1 million requests). Which plan our account has was not looked up.

### Questions for the maintainers

1. **Is it enough to find a swap afterwards, and to say plainly that one aimed at a single person goes unseen?** Recommended: yes. Nothing available today does better for people who install nothing.
2. **Where does the hourly check run, and do we want a second builder?** Recommended: on GitHub now, building for itself. Add a place outside both GitHub and AWS when a customer asks. Until then a break-in at GitHub can fool both the build and the check.
3. **Is the alarm public?** Recommended: yes, a public issue like the other failed jobs. The run's log is public anyway. `SECURITY.md` asks others to report privately, so this is an exception for our own job.
4. **Sigstore's public log, or signed GitHub Releases?** Recommended: Sigstore, as for the CLI. We hold no key, and we can't remove an entry.
5. **Does a release wait for its attestation?** Recommended: no. Otherwise an outage at Sigstore stops an urgent fix. A release without one shows up when someone runs step 5's check.
6. **Do we recommend the CLI on `/security` to those who need the most?** Recommended: yes, with the limits in the table, and only when both people use it.
7. **When do we look at the extension, WAICT and the import map again?** Recommended: when WAICT is on by default in one stable browser, or when a customer asks and would install an extension. The import map comes with either of them, not before.

## Consequences

- If the maintainers accept this, steps 1 to 5 become issues, and the record turns Accepted when step 5 merges. If they want only some of it, the record changes first.
- A server that recognises the hourly check can fool it. GitHub's addresses are public, and the check's requests don't look exactly like a browser's.
- A visitor can get bad code for up to an hour before the check runs, and longer when GitHub delays or drops a run. A browser can keep a bad `/assets/` file for up to a year after it is gone from the site.
- The hourly job runs the packages our lockfile names. It holds no secret and can write nothing.
- Files that older releases left in the bucket are still served and still not checked. The signaling server's image isn't checked either.
- The public log gets one entry per release, with this repository's name, the workflow, the commit and the files' names and hashes. It holds nothing about visitors.
- Not tested: an attestation of the pages, since there is none yet, and how an import map behaves in Safari itself.
