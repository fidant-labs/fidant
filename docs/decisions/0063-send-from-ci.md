# 0063: Sending from CI

- Status: Proposed
- Date: 2026-12-03
- Linear: FID-518

This record is Proposed and amends nothing yet. Whichever option it settles on, the pull requests that build it would amend these passages, and each names its replacement then:

- 0061's CI section (`0061-print-links-for-scripts.md`, "CI" under Decision), which says FID-518 "may relax or replace this rule".
- 0041's reading of 0001's class K (`0041-send-from-the-command-line.md`, "Where content and keys may appear"), which allows a link's key in the memory of the `fidant` process and on the sender's own stdout, clipboard and screen.
- The key invariant in `AGENTS.md` ("Keys live only in the URL fragment, in browser memory, or in the memory of the `fidant` command on the sender's own machine"), since a hosted runner is not the sender's own machine.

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

- **A held `join`.** The server parks one guest per link while its socket stays open, and pairs it when someone hosts the link, with caps per address. A server and protocol change, and a new log event for the parked join.
- **A page that retries joins.** No server change. Each try is one `refused` log line with reason `unknown`, and the tries count against the per-socket message limit and the per-address socket cap. The receive page ends on `unknown` today, so the request page needs its own loop.
- **Swapped roles.** The page hosts the link ID and the job joins. No server change, but in `peer.ts` the sender offers and the recipient answers, so the job would need a sender that answers instead. The largest change of the three.

## Decision

Pending.

## Consequences

Pending.
