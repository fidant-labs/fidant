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
