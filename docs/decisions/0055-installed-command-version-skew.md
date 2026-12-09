# 0055: How an installed command and the pages handle version skew

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-574
- Features: cli, handoff, cli-release

This record amends three passages that assume the command runs from a checkout. Read them with the replacements under Decision below:

- In 0042 (`0042-single-use-handoff-token.md`), the last sentence of its fifth Consequence: "The command runs from a checkout, so whoever sees this pulls and runs a current one." See "What an older command sees".
- In 0040 (`0040-hand-a-file-from-the-command-to-the-send-page.md`), under Consequences, Limits, the bullet "The command runs from a checkout of this repository, as `node apps/cli/src/main.ts <file>`. Nothing publishes it yet." See "The floor".
- In 0040, also its first Consequence, "Nothing new reaches Fidant's servers." See "The floor".
- In 0046 (`0046-command-signaling-name-and-type.md`), its third Consequence: "An older checkout reads `/signals.json` with the strict check, so a later field in its entries stops older checkouts until they update." See "No compatibility promise while the command is 0.x".

## Context

- Until now the `fidant` command ran only from a checkout, and whoever ran an old one could pull. FID-529 and FID-530 ship its release tarball through the Homebrew tap (0068), so people will keep older installs. Homebrew never upgrades an installed formula by itself, only when someone runs a command such as `brew upgrade`, and `brew pin` keeps a version (https://docs.brew.sh/Manpage). An install with `npm install -g <tarball URL>` gets no update check at all.
- The only version check today is between peers. Each side's first sealed signal is the marker `fidant-v<FRAME_VERSION>` (`packages/transfer/src/peer.ts`, `FRAME_VERSION` in `packages/transfer/src/frames.ts`, now 4). On a mismatch the connection closes with `outdated` or `peer-outdated`, and the page (`receive.problems.outdated` and `senderOutdated` in `apps/web/src/i18n/en.ts`) and the command (`apps/cli/src/sender.ts`, the texts in `apps/cli/src/menu-view.ts`) say which side is older. Neither names `brew upgrade fidant`.
- The signaling server has no version check, and the command sends no version. The server parses each client message with exact keys (`hasKeys` in `packages/protocol/src/signaling.ts`) and answers anything else with `error` `bad-message` and close 1008 (`apps/server/src/signaling.ts`). The command logs the error and reconnects, with no end (`apps/cli/src/sender.ts`); only a refused `turnLinks` has a way back (FID-449, 0036). The other way round, a server message with a new field fails an older command's exact-key parse and is dropped with only a console warning (`packages/transfer/src/signaling-client.ts`). If that message is `joined`, the transfer never starts and nothing says why.
- The command already finds its signaling server at run time (0046). It sends `GET /signals.json` to the origin (`findSignaling` in `apps/cli/src/signaling.ts`) and falls back on the first entry of the bundled `apps/web/signals.json` only when fidant.se answers 404. The list's check is strict (`packages/transfer/src/signaling-list.ts`), so a new field in an entry stops older commands (0046, Consequences). On 2026-12-02, `curl -sI https://fidant.se/signals.json` showed 200, `content-type: application/json` and `cache-control: no-cache`.
- Before it sends, the command makes a `HEAD` reach check of the origin (`checkReach` in `apps/cli/src/reach.ts`) and then the `GET /signals.json` (`apps/cli/src/main.ts`). `fidant --browser` makes neither: it talks to no Fidant server.
- The handoff (`packages/protocol/src/handoff.ts`) already tolerates one older command: the page's `/drop` request is fire and forget, and an older command answers it 404 (`apps/web/src/lib/local-file.ts`, 0052). A change to `/session` or `/file` breaks either side, as 0042 says of its own change.
- `fidant --version` prints `version` in `apps/cli/package.json`, 0.1.0. Each release in the tap is that version (0068).

## Options considered

### How long an older command keeps working, and what it sees

| Option                                                                                                         | For                                                                                                                                                        | Against                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. No promise and no check (today)                                                                             | Nothing to build                                                                                                                                           | A break shows as a reconnect loop or a silent stall, and nothing names the fix                                                                                                                        |
| B. The command sends its version on `/signal`, and the server refuses one that is too old                      | One place decides, for every origin that runs our server                                                                                                   | A new field in a signaling message and a new trace. Misses the handoff, which reaches no server, links built for another origin, and servers we don't run. A server change for a rule about the pages |
| C. A floor inside `/signals.json`                                                                              | No new request                                                                                                                                             | Changes that file's strict form, which today's command refuses. Mixes where to signal with which command may                                                                                          |
| D. The pages publish a floor at `/command.json`, which the command reads at start in place of the `HEAD` check | Same origin and one request, only on another path. The pages and the floor ship in one release. Works for the handoff and any origin that serves our pages | One more file the build emits and the command parses, and a new check before every run                                                                                                                |

How long a supported window runs: 30 days after a newer release is in the tap; the newest two releases; or no promise while the command is 0.x.

### Compatibility of what a released command uses

What a released command shares with the pages and the server: the signaling messages both ways, the link format, the frames, the handoff and the form of `/signals.json`, and the bundled fidant.se signaling name.

- **Break freely**, with nothing to tell the older command. Today's state.
- **Expand, then contract over a window**: accept the old and the new form until every supported release sends the new one, then drop the old. Safe, but each change takes two pull requests a window apart.
- **Loosen the command's exact-key parsers** so unknown fields pass. Rejected: strict parsing is deliberate, a parser that ignores fields hides mistakes, and it would not help releases already installed.

How CI checks it: frozen message fixtures from each release, checked against the parsers, which catch a change of form but not of behaviour; or running each released tarball through the command's e2e specs against the pull request's stack, which catches both.

### Where the command finds its signaling server

- **Bundled only.** Rejected: an installed command keeps the address it was built with, and a move of fidant.se's server breaks every install.
- **Read at run time, with the bundled entry as fidant.se's fallback on 404** (today, 0046).
- **Read at run time, with no fallback.** A release that hasn't uploaded `/signals.json` yet, or a box brought back by a forward pull request (0044, "The way back") that serves none, would stop every command.
- **DNS or the CSP header.** Rejected in 0046.

## Decision

Option D, with no compatibility promise while the command is 0.x. This is policy for FID-607 to build: until it merges, the command still makes the `HEAD` check and reads no floor, and `docs/how-fidant-works.md` describes that.

### The floor

- The pages publish `/command.json` as `{"minimum":"X.Y.Z","current":"<version>"}`, where `current` is `version` in `apps/cli/package.json`. Every web build emits it, with or without `SIGNALS_FILE`, so the local stack and `pnpm e2e` serve it too.
- One constant holds the minimum. It names a version the tap has published, or the version the same pull request's merge releases (below), and is never above `apps/cli/package.json`'s version, so a checkout of the commit the pages were built from is always supported. An older checkout can be below the floor, like any older install.
- The command sends `GET /command.json` to the origin at start, in place of today's `HEAD` reach check, with no body, cookies or file data, following no redirect, with the same time and size limits as `GET /signals.json`. The origin sees one request on the same origin as before, only on another path. `fidant --browser`, which today makes no request to the origin, makes the same `GET` before it serves the file: one new request from the sender's address to the origin, with nothing of the file in it.
- This replaces 0040's Limits bullet: the command runs from a checkout or from a release in the tap (0068), and the floor decides which releases still run.
- This replaces 0040's first Consequence: before it serves the file, `fidant --browser` sends the origin this one `GET`, which carries nothing of the file, its name or the token. Everything else about the handoff still reaches no Fidant server.

### What an older command sees

- Below the floor: before any socket or handoff, the command exits with status 1 and its own fixed text, which names its version, the minimum and the way to upgrade for how it was installed: `brew upgrade fidant` for a Homebrew install, `git pull` for a checkout, and installing a newer release from the tap for any other install, such as `npm install -g` of a tarball. It prints nothing else from the file, because text from the network can carry terminal escapes; only version strings that pass the check (`X.Y.Z`, digits only) are printed.
- Supported but behind `current`: one line on stderr, "a newer fidant is available …" with both versions and the same way to upgrade. When the menu is in use, the line comes after the menu closes.
- A frame mismatch with a peer: the command's `outdated` text and the page's `senderOutdated` text are reworded to name the way to upgrade: the command's own text as below the floor, and the page's, which can't tell how the command was installed, `brew upgrade fidant` first.
- `/command.json` missing, failing or malformed: the command goes on (fails open). Other origins, the local stack and a box brought back by a forward pull request (0044, "The way back") may serve no floor, and the origin that could lie about it already serves the pages. When the origin can't be reached at all, sending still stops with today's reach message, since its links and `/signals.json` need the origin; `--browser` goes on.
- This replaces 0042's last sentence of its fifth Consequence: a command older than a change to the handoff is below the floor, and is told how to upgrade before it serves anything.

### No compatibility promise while the command is 0.x

- Any pull request may break a form a released command uses: the signaling messages either way, the link format, the frames, the handoff, the form of `/signals.json` and the bundled signaling name.
- Such a pull request bumps `version` in `apps/cli/package.json` and raises the floor to that version in the same pull request. Its merge releases the new command (FID-530), and the pages tell every older command to upgrade, instead of leaving it in a reconnect loop or a silent stall.
- The release run publishes the pages and the tap's release separately, so for the length of that run the pages can name a floor the tap doesn't have yet. An older Homebrew install is then told to run `brew upgrade fidant`, which finds nothing newer until the tap's release is out. The message still names the right action.
- This replaces 0046's third Consequence: a later field in `/signals.json`'s entries is a breaking change, and its pull request raises the floor, so older commands are told to upgrade instead of stopping at the check.
- The feature-parity rule still lands the page and the command in one pull request.
- Before 1.0, a new record sets a support window. The windows and the expand-then-contract option under Options considered stay on file for it.

### How CI checks it

- A unit test records the floor that goes with each `FRAME_VERSION`, so a change of `FRAME_VERSION` fails until the pull request raises the floor and records the pair.
- A unit test checks that the floor is at most `apps/cli/package.json`'s version.
- A compat e2e job runs every published release at or above the floor through the command's e2e specs against the pull request's stack. For each it downloads the tarball from the tap, checks its sha256 and attestation, and installs it with `npm ci --omit=dev --ignore-scripts`. The job fails when the floor names neither a published release nor the pull request's own `apps/cli/package.json` version, and skips with a notice until the first release exists. It catches a breaking change that forgot to raise the floor.

### The signaling address

The command keeps reading `/signals.json` on every run (0046), and keeps the bundled fidant.se entry as the fallback on 404. The pages keep `/signals.json` at its path.

## Consequences

- FID-607 builds `/command.json`, the floor's constant, the command's `GET` in place of the `HEAD` check (and before the handoff), the too-old and newer messages, the reworded outdated texts in English and Swedish, the unit tests, and the updates to "Every path and its traces" in `docs/how-fidant-works.md`, the `/how/traces` explorer and the text that names the `HEAD` check, for the changed request path. For the handoff's new request it also updates the handoff's row in "Every path and its traces" and the sentences that say the handoff talks to no Fidant server: "It talks to no Fidant server" in "Handing a file from the command" in `docs/how-fidant-works.md`, and the `technical` text in `apps/web/src/i18n/en.ts` ("It talks to no server of ours") and `sv.ts` ("Det pratar inte med någon av våra servrar"). It also updates the notes in "Sending from the command" and "Handing a file from the command" there that say nothing tells an older copy yet. It blocks FID-530: 0.1.0 must already read the floor, or the only way to retire it is to break it with nothing that tells its users why.
- FID-608 builds the compat e2e job. It touches `.github/`, so it needs a maintainer's approval.
- Each breaking pull request also cuts a release of the command.
- A Homebrew install held with `brew pin` is told to upgrade, and stays below the floor until someone runs `brew unpin fidant`.
- `brew upgrade` can also move Node under an installed command; `node-datachannel` uses N-API, so that is expected to keep working, but this policy doesn't cover it.
- An `npm install -g` install hears of a newer release only through `/command.json`.
