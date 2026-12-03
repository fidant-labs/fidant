# 0063: Sending from CI

- Status: Proposed
- Date: 2026-12-03
- Linear: FID-518

This record is Proposed and amends nothing yet. Whichever option it settles on, the pull requests that build it would amend these passages, and each names its replacement then:

- 0061's CI section (`0061-print-links-for-scripts.md`, "CI" under Decision), which says FID-518 "may relax or replace this rule".
- 0001's "Not secret" list and its secret classes (`0001-e2e-tests-and-leak-model.md`), which would gain both public keys as not secret and the page's private key and the derived secret as class K.
- 0041's reading of 0001's classes C and K (`0041-send-from-the-command-line.md`, "Where content and keys may appear"), which allows a file's content (C) and a link's key (K) in the memory of the `fidant` process on the sender's own machine, and the key on the sender's own stdout, clipboard and screen.
- The key invariant in `AGENTS.md` ("Keys live only in the URL fragment, in browser memory, or in the memory of the `fidant` command on the sender's own machine"), whose "the sender's own machine" doesn't say whether a hosted runner, a machine the CI provider operates, counts as one (see "The sender's machine" under Decision).

## Context

### The problem

FID-518 asks how a CI job sends a file it built, or a secret it holds, to a person. Three things stand in the way:

- **The link carries the key.** Every link holds the recipient's key in its fragment, and CI logs are kept and often widely readable. Whoever reads the link can take the file.
- **CI has no browser.** FID-519 (0041) gave the `fidant` command a sender in Node that needs none, so this part is solved.
- **Waiting costs.** The job waits for the recipient to open the link and press Download, which costs runner minutes and needs a timeout.

### What the command does in CI today

- 0061 lets a link reach stdout only with `--print-links`. When `CI` is set to anything but the empty string, `false` or `0` (`inCI()` in `apps/cli/src/link-output.ts`), `--print-links` is refused unless stdout is a regular file, which `stdoutIsFile()` in `apps/cli/src/main.ts` checks with `fstatSync(1).isFile()`. 0061 calls this partial and says FID-518 "may relax or replace this rule".
- FID-616 found a hole in that rule. On GitHub Actions, `$GITHUB_STEP_SUMMARY` and `$GITHUB_OUTPUT` name regular files too, so `fidant --print-links f > "$GITHUB_STEP_SUMMARY"` passes the check. The step summary shows on the run's summary page, which, as far as we know, anyone who can read the run sees, and for a public repository that is anyone (untested, below). A step output can be passed to later steps and jobs and echoed into their logs. So "a regular file" is not "out of the log".
- `--wait` (`apps/cli/src/idle-timer.ts`, used by `apps/cli/src/send.ts`) times only idle states, while the recipient is `waiting` or `offered`. It defaults to 10 minutes, allows at most 35791, and ends the run with exit 124 (0057). A download under way is never cut off, so in a job the hard cap is the job's own `timeout-minutes`.

### How a link works

- A link is `${origin}/r/<linkId>#<secret>`, and the client picks both parts (`createLink` in `packages/transfer/src/link.ts`).
- Every key comes from the secret and the link ID through HKDF: the signal key with the link ID as salt and info `fidant/v1/signal`, each file key with the transfer ID and attempt as salt and info `fidant/v2/file` (`packages/transfer/src/keys.ts`).
- The server lets any client `host` a link ID that no other socket hosts (`host()` in `apps/server/src/signaling.ts`). It never sees the secret.
- A `join` for a link nobody hosts is refused with `unknown`, or with `starting` within the warm-up window after a server start (0018, `join()` in the same file), and logged as `refused`. The receive page ends the attempt on `unknown` and asks again only after `starting` (`apps/web/src/receive/ReceivePage.tsx`).
- The server makes a `mark` only for an emailed link, and email is off (0030). Nothing else on the server ties a link to a person.
- The sender offers and the recipient answers (`packages/transfer/src/peer.ts`). 0001 seals the SDP under the link key to protect the DTLS fingerprint against a hostile signaling server swapping it.

### GitHub Actions and GitLab CI

- GitHub sets `CI` to `true` and `GITHUB_ACTIONS` to `true` in every job, and gives each step the paths of files it can write: `GITHUB_STEP_SUMMARY`, `GITHUB_OUTPUT`, `GITHUB_ENV`, `GITHUB_STATE` and `GITHUB_PATH` (https://docs.github.com/en/actions/reference/workflows-and-actions/variables). GitLab sets `CI` to `true` (https://docs.gitlab.com/ci/variables/predefined_variables/).
- GitHub's workflow commands include `::add-mask::`, which masks a value in the log from then on, and the step summary, which shows on the run's summary page. "Summaries automatically mask any secrets that might have been added accidentally", which means secrets GitHub already knows, not a link made during the run. The page doesn't say who can see a summary (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands).
- GitLab masks only variables defined in the project's or group's settings, only values that meet its format rules, and calls masking "not a guaranteed way" to keep a value out of logs (https://docs.gitlab.com/ci/variables/#mask-a-cicd-variable).
- GitHub keeps logs and artifacts 90 days by default, and a private repository can set anywhere from 1 to 400 days (https://docs.github.com/en/organizations/managing-organization-settings/configuring-the-retention-period-for-github-actions-artifacts-and-logs-in-your-organization).
- GitHub bills minutes on hosted runners for private repositories (https://docs.github.com/en/billing/concepts/product-billing/github-actions), and GitLab counts compute minutes on its hosted runners (https://docs.gitlab.com/ci/pipelines/compute_minutes/).
- GitHub's hosted runners are virtual machines that GitHub operates (https://docs.github.com/en/actions/concepts/runners/github-hosted-runners). A key in the job's memory is in GitHub's machine, not the sender's.
- Browsers and Node both have ECDH on P-256 through `crypto.subtle.deriveBits` (https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto/deriveBits).

### Untested

None of these is settled by the pages above. Each needs a test run before the decision rests on it:

- Whether dispatching a workflow (`workflow_dispatch`) needs write access to the repository. Experiment: from an account with only read access to a test repository, try to dispatch a workflow, in the web UI and with `gh workflow run`.
- Whether the `::add-mask::` line itself shows the value in the log. Experiment: a public test repository's job runs `echo "::add-mask::$v"` with a made-up `v`, then `echo "$v"`, and we read the raw log.
- Whether GitHub reads workflow commands written to stderr. Experiment: the same job writes `::add-mask::` to stderr, then the value to stdout.
- Whether `workflow_dispatch` inputs show on the run page, in the REST API's run data or in the step headers of the log. Experiment: dispatch a run with a made-up input, then read the page, `gh api repos/<owner>/<repo>/actions/runs/<id>` and the raw log.
- Who can see a run's step summary. Experiment: write a made-up value to `$GITHUB_STEP_SUMMARY` in a public test repository and open the run signed out.
- Whether a line that isn't `name=value` in `$GITHUB_OUTPUT` fails the step with an error that echoes it into the log. Experiment: write a made-up URL alone into `$GITHUB_OUTPUT` and read the log.
- Whether GitLab can mask a value a job makes at run time. Its page names only variables from settings. Experiment: a GitLab job prints a value it made and we read the log.
- Whether GitHub rounds each job's minutes up to whole minutes, and whether a job without `timeout-minutes` stops after 360 minutes. Experiment: a 10-second job and the billing page, and a job that sleeps past 360 minutes in a public test repository.

## Options considered

The forward direction (d, e and f) is today's: the job makes the link and must get it to a person. The reverse direction (a and b) starts at the recipient, whose request page makes a request link, `https://fidant.se/a/<linkId>#<key>`, that the job is given and sends to. Option c keeps the forward direction and has the command post the link itself.

- **a. Reverse, with a symmetric secret.** The request link holds `<linkId>#<secret>` as today's link does. The job is given it as a CI secret, hosts the link ID and sends.
- **b. Reverse, with a public key.** The request link holds only the recipient's ECDH P-256 public key, `https://fidant.se/a/<linkId>#<public key>`, and the page keeps the private key. The job makes a throwaway key pair, sends its public key to the page, and both derive the link secret as HKDF(ECDH shared bits, salt = link ID bytes, info `fidant/v1/request`). From there `keys.ts`, the frames and `peer.ts` are unchanged.
- **c. A webhook posted by the command.** A Slack or Mattermost incoming webhook URL sits in a CI secret, and the command posts the link there instead of printing it.
- **d. A file, as today (0061).** `--print-links` into a regular file in CI.
- **e. A file, tightened.** As d, but refused when stdout is the same file, by device and inode, as any path in `GITHUB_STEP_SUMMARY`, `GITHUB_OUTPUT`, `GITHUB_ENV`, `GITHUB_STATE` or `GITHUB_PATH`.
- **f. Masking the link.** The command emits `::add-mask::` on GitHub, or the job relies on GitLab's masking, before the link is printed into the log.

| Option             | Key exposure                                                                                                                                     | Spoofing                                                                                                                                                                      | Runner minutes, unattended jobs                                                         | New invariant exceptions                                                                                      | Server and core changes                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| a. Reverse, secret | The request link is a key: wherever the CI keeps or shows the secret, a reader can take the file, or host the link first                         | Anyone with the request link can send their own file                                                                                                                          | The recipient waits, not the job. A job with no page open must wait or fail             | The key in a CI secret store and on the runner                                                                | A request page, `/a/`, and a way for it to wait (below). Keys unchanged                 |
| b. Reverse, public | No key leaves the recipient's browser and the job's memory. The request link may be logged                                                       | Anyone with the request link can send their own file. A public key is public, so the design assumes a hostile server has it too. The job's file stays sealed to the recipient | As a                                                                                    | The derived key on the runner                                                                                 | As a, plus an ECDH step before `keys.ts`, and the job's public key carried in signaling |
| c. Webhook         | The key goes to the chat service, which keeps it in the conversation, and to anyone who reads the channel                                        | None in the transfer. Anyone with the webhook URL can post a link that looks like ours                                                                                        | The job waits for the recipient, up to `--wait` and `timeout-minutes`. Works unattended | A new exception like 0032's "A link posted into a chat", and the command POSTs keys to any URL a secret names | None on the server. The command gains an HTTP POST                                      |
| d. File (0061)     | Out of stdout's log, but `$GITHUB_STEP_SUMMARY` and `$GITHUB_OUTPUT` pass the check (FID-616), and the job must still pass the link on somewhere | None: the job makes the link, and 0001's sealed SDP holds                                                                                                                     | As c, and the link still has to reach a person                                          | The key on the runner and in the file                                                                         | None                                                                                    |
| e. File, tightened | As d, minus the five GitHub files. It can't see an uploaded artifact or GitLab's `artifacts:reports:dotenv`, and a job can still print the file  | As d                                                                                                                                                                          | As d                                                                                    | As d                                                                                                          | The command checks five paths                                                           |
| f. Masking         | GitHub only, and only after the mask is set. Whether the mask line shows the value is untested. GitLab masks only values from settings           | As d                                                                                                                                                                          | As c                                                                                    | The key on the runner, and in the log wherever masking fails                                                  | The command must know which CI it runs in                                               |

### How a request page waits for the job

In a and b the page is open before the job runs, and today's server refuses a `join` for a link nobody hosts. Three ways around it:

- **A held `join`.** The server parks one guest per link while its socket stays open, and pairs it when someone hosts the link, with caps per address. It applies only to a join that asks for it, by a new field that only the request page sends. A `/r/` join keeps 0018's refused `unknown` or `starting`, which `apps/web/src/receive/ReceivePage.tsx` relies on. A server and protocol change, and a new log event for the parked join.
- **A page that retries joins.** No server change. Each try is one `refused` log line with reason `unknown`, and the tries over one socket count against `messagesPerWindow`. A refused `join` leaves the socket open for another, so they don't count against the per-address socket cap, which counts sockets open at once. The receive page ends on `unknown` today, so the request page needs its own loop.
- **Swapped roles.** The page hosts the link ID and the job joins. No server change, but in `peer.ts` the sender offers and the recipient answers, so the job would need a sender that answers instead. The largest change of the three.

## Decision

Request links (option b) for a job that a person waits for, a held `join` (the first way under "How a request page waits for the job") to let the page wait, and the tightened file (option e) for a job nobody waits for. Not the webhook (c), and not masking (f). This is policy for the follow-up pull requests in Consequences to build. Until the first of them merges, the command and the server work as 0061 and the Context above say.

### Request links

- The recipient opens a new page, "Ask for a file", at `/a/`. It makes a non-extractable ECDH P-256 key pair and a link ID, and shows the request link `https://fidant.se/a/<linkId>#<public key>`. The private key never leaves the page's memory.
- The request link holds no secret. It may sit in a `workflow_dispatch` input, a CI variable, an issue or a job log. Whoever reads it can send the recipient a file (below), but can't open one.
- The job runs `fidant --answer <request link> <file>`. The flag name is a proposal for the command's pull request to settle. It is refused with exit 2 together with `--to`, `--print-links` or `--browser`, since it makes no link to pass on and names its one recipient itself. It is allowed with `--secret`: a job sending a secret it holds to the person who asked for it is useful.
- The job makes a throwaway ECDH P-256 key pair and derives the link secret as HKDF(ECDH shared bits, salt = the link ID's bytes, info = `fidant/v1/request` followed by the recipient's public key and then the job's public key). Binding both keys into `info` means a swapped key, or a P-256 point and its negation, which give the same shared x, makes the two sides derive different secrets, so the exchange fails closed and not only in the fingerprint comparison. From there `keys.ts`, the frames and `peer.ts` run unchanged: the job hosts the link ID, the page joins it, the job offers and the page answers, with the SDP sealed under the signal key as 0001 asks.
- The job's public key reaches the page unsealed through signaling, in the job's first `relay` message, before its sealed offer. It is not secret, and needs no sealing: a key that sealed it would have to come from the exchange it starts. The amendment that puts both public keys on 0001's "Not secret" list is made by the record that Accepts this one, or by the core pull request's record, which names the passage it replaces.
- One request takes one file. Several files go as one archive, which the job makes with `tar`. The first sender to host the link ID wins: the server refuses a second host with `already-hosted` (`host()` in `apps/server/src/signaling.ts`). That reply is also the normal one when the job's own socket reconnects while the server still holds the old socket's links, for about a minute, so the job keeps re-hosting every 5 s as today (`apps/cli/src/sender.ts`, `REHOST_AFTER_MS` in `packages/transfer/src/signaling-client.ts`). It reports the request as taken, with exit 1, only once the page tells it so or a time limit passes. The server doesn't tell another socket from the job's own old one (0074, `0074-held-join-for-request-pages.md`). 0074 recommends the page-side option, where the page refuses every key but the first sender's, and the job's time limit; FID-644 and FID-645 settle them. Once the page has its file, it stops joining.
- `--from <name>`, which the command already has, lets the job name itself. The name goes in META's `from` field under the file key, as today (`packages/transfer/src/frames.ts`), never in plaintext signaling, and the page shows it marked as unverified, since the job types it.
- The job prints a key fingerprint on stderr: SHA-256 of its own public key, truncated to 128 bits, as base64url (22 characters). It is computed only from a public key, so it is not secret and is safe in a log. The recipient may copy it from the job log and paste it into the request page, which compares it with the fingerprint of the key it actually used and says "match" or "no match". The comparison is optional. Without it, a hostile server that swaps the job's key is not detected.
- The fingerprint is long on purpose. A short code, such as the six digits of FID-517's safety number, would not work here. The page's public key is public and the job's key travels unsealed, so a hostile server knows both before any code is fixed, and could try about 10^6 key pairs until one gives the code the recipient expects. The safety number is safe only because `commitFingerprint` in `packages/transfer/src/check.ts` makes a side commit to its key before it sees the other's. This exchange has no such step, so only length protects it: at 128 bits, grinding is infeasible.
- Runner minutes: the recipient is online before the job runs, so the job connects within seconds. In request mode `--wait` covers only a page that closed before the job hosted, and its default there is 2 minutes, not 10.

### What a request link doesn't stop

A public key in the link means the exchange is not authenticated. This is accepted, and stated as it is:

- **Anyone holding the request link can send the recipient a file of their own.** In a public repository, that is anyone who can read the run. They host the link ID first, and the real job then fails visibly, as above.
- **A hostile signaling server can swap the job's public key for its own.** The page then derives its secret from the server's key, so the server can finish the exchange with the page and send it a file of its own in place of the job's. It cannot read the job's file: the job derives its secret from its own private key and the recipient's public key, which it reads from the request link and not from the server, and the server holds neither private key, and the job's derivation binds both public keys, so a swapped key gives it a different secret. The job's sealed offer stays closed to it, and the job fails or runs out its `--wait`. The same holds for a third party who races the job.
- **Whoever can change the request link on its way to the job decides who gets the file.** The link is public but must reach the job unaltered. Someone who can edit the CI variable or dispatch the workflow with a link of their own receives the job's file. On GitHub, dispatching a workflow needs write access to the repository, as far as we know (untested, see Context); a job that reads the link from a place more people can write is the job's own choice.
- **Whoever hosts the link ID first learns the recipient's network addresses.** The page answers without a click, so a sender who reads the request link and hosts first completes signaling with it and sees the page's ICE candidates, which hold the recipient's addresses, and that the page is open. 0001 accepts only that the recipient sees the sender's local IPs. This is accepted. The page issue may settle an option: the page holds its answer until the recipient presses Accept.
- What helps: one sender per request, the `--from` name marked unverified, and the optional key fingerprint comparison, which shows "no match" when the key the page used is not the one the job printed. It does not tell who sent. BankID and verified transfers will add a sender identity later.

### Jobs nobody waits for

- They keep 0061's file path, tightened as option e: `--print-links` is also refused when stdout is the same file, by device and inode, as any path in `GITHUB_STEP_SUMMARY`, `GITHUB_OUTPUT`, `GITHUB_ENV`, `GITHUB_STATE` or `GITHUB_PATH`. That is FID-616's fix, built in FID-616.
- The command can't see an uploaded artifact, GitLab's `artifacts:reports:dotenv`, or a job that prints the file into its log. The docs say so. What a job does with the link next is the job's own act, like pasting a link into a chat.
- The docs tell such a job to set `--wait` and the job's `timeout-minutes`, since a download under way is never cut off.

### Not chosen

- **The webhook (c)** is rejected. It needs a new exception to both invariants, and the command would POST keys to any URL a secret names. A job that wants a link in a chat can already write it to a file and post it with its own `curl`, which is its own act. Revisit if users ask for it.
- **Masking (f)** is not relied on. It works only on GitHub, only after the mask is set, and whether the mask line shows the value is untested. GitLab can't mask a value a job makes at run time.

### The sender's machine

A CI runner counts as "the sender's machine" in the key invariant and in 0041's classes C and K: the file's content and the key are in the memory of the `fidant` process on the machine the sender runs it on, a hosted runner included. `AGENTS.md`'s wording changes in the request-link pull request, which needs a maintainer's approval for that file, not here.

## Consequences

- Nothing on `main` changes with this record: no code, no `AGENTS.md`, no `docs/how-fidant-works.md` and no web text. 0061 is not edited. Its CI section is amended from FID-616's merge, and this record names the replacement then.
- This record stays Proposed. It becomes Accepted when the command's request-link pull request merges, and that pull request amends 0041's reading of class K and the key invariant, as the header says.

### Follow-up work

- **The server issue.** The held `join`: for a join that asks for it with a new field that only the request page sends, the server parks one guest per link while its socket is open and pairs it when someone hosts the link, with a cap on parked guests per address. A `/r/` join keeps 0018's refused `unknown` and `starting`. For `already-hosted`, 0074 (`0074-held-join-for-request-pages.md`) decided that the server doesn't tell another socket from the job's own old one, and recommends the page-side option, which FID-644 settles: the page, once paired with a first sender, refuses any other public key across rejoin and recovery (0031, 0033). A new log event for the parked join, added to `packages/protocol`, to "Every path and its traces" in `docs/how-fidant-works.md`, to the `/how/traces` text and to `packages/protocol/src/transfer-paths.test.ts`.
- **The core issue.** `packages/transfer/src/request.ts`: make a request, read a request link, derive its secret, and make the key fingerprint, with unit tests. Its record, 0071 (`0071-request-links-in-the-leak-model.md`), puts both private keys, their shared bits and the derived secret in class K and both public keys and the key fingerprint on 0001's "Not secret" list, and says which passages of 0001 it replaces. The pull request adds 0071, not 0063, to the list of records that amend 0001 in `AGENTS.md`'s "What counts as a leak" bullet, which needs a maintainer's approval.
- **The page issue.** The request page in `apps/web`: its route in `PAGES` in `apps/infra/edge/site.js`, which needs a maintainer's approval, and in `apps/e2e/src/pages.test.ts`; `docs/how-fidant-works.md`; the `technical` text in `en.ts` and `sv.ts`; `/how`, `/privacy` and `/security` wherever they become untrue.
- **The command issue.** `fidant --answer`, the key fingerprint on stderr, the 2-minute `--wait` default in request mode, `--help`, an e2e spec, and the `AGENTS.md` invariant wording for a CI runner.
- **Parity.** The send page's side, a browser answering a request link, lands in the same pull request as the command. `apps/cli/src/parity.ts` lists only what the page does that the command doesn't, so it has no place for a gap on the page's side; if the page's side can't land with it, that pull request files a Linear issue for it.
- **FID-616** gains the five-file refusal.
- **CI recipes** for GitHub Actions and GitLab, with `--wait` and `timeout-minutes`, in the command's own docs, not in the web text.
- **FID-517** gets a note that the key fingerprint and its safety number are different checks. The safety number relies on a commitment step, which lets it be short. The fingerprint has none, so it relies on length. Neither should be shortened to look like the other.

### The command floor

- A request link is a new link kind, but the frames don't change, so `FRAME_VERSION` and the test that pairs it with the floor don't move.
- 0055 raises the floor for a change that breaks a form a released command uses. A released command only sends: it hosts, offers and never joins, and it never reads a request link. The held `join`, its new log event and any new message to a parked guest reach only pages. The job's public key rides in an ordinary `relay` message that only `--answer` sends. These are additive, so `AGENTS.md`'s rule asks for no version bump and no new `MINIMUM_COMMAND`. If the server issue changes a message the released command does receive, such as `joined`, `left` or `error` (the command never receives `refused`, which the server sends only to guests), that pull request bumps the version and raises the floor as 0055 says.

### Accepted risks

- Anyone with the request link, a hostile signaling server included, can send the recipient a file of their own, and a hostile server can swap the job's public key to do so. Neither can read the job's file. The real job then fails. The optional key fingerprint comparison is the only way to tell a swapped key, until verified transfers, and without it a hostile server's spoofing is undetected.
- Whoever can change the request link on its way to the job receives the job's file.
- Whoever hosts the link ID first learns the recipient's network addresses and that the page is open.
- A job nobody waits for still passes a link with its key on, and the command sees only five of the places that link can go.

### The untested items in Context

- Still matter: whether dispatching a workflow needs write access, for the request-link risk above; who can see a step summary, and whether a bad line in `$GITHUB_OUTPUT` echoes into the log, for what FID-616's docs say about a job that writes there itself; and how GitHub rounds minutes and whether a job without `timeout-minutes` stops at 360 minutes, for the recipes' advice to jobs nobody waits for.
- No longer matter: whether `workflow_dispatch` inputs show on the run page, in the API or in the log, which mattered only for a request link that holds a key (option a); whether the `::add-mask::` line shows its value, whether GitHub reads workflow commands on stderr, and whether GitLab can mask a run-time value, which mattered only for masking (f).
