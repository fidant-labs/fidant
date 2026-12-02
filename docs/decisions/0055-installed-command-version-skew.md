# 0055: How an installed command and the pages handle version skew

- Status: Proposed
- Date: 2026-12-02
- Linear: FID-574

## Context

- Until now the `fidant` command ran only from a checkout, and whoever ran an old one could pull. FID-529 and FID-530 ship its release tarball through the Homebrew tap (0050), so people will keep older installs. Homebrew never upgrades an installed formula by itself; only `brew upgrade` does, and `brew pin` keeps a version (https://docs.brew.sh/Manpage). An install with `npm install -g <tarball URL>` gets no update check at all.
- The only version check today is between peers. Each side's first sealed signal is the marker `fidant-v<FRAME_VERSION>` (`packages/transfer/src/peer.ts`, `FRAME_VERSION` in `packages/transfer/src/frames.ts`, now 4). On a mismatch the connection closes with `outdated` or `peer-outdated`, and the page (`receive.problems.outdated` and `senderOutdated` in `apps/web/src/i18n/en.ts`) and the command (`apps/cli/src/sender.ts`, the texts in `apps/cli/src/menu-view.ts`) say which side is older. Neither names `brew upgrade fidant`.
- The signaling server has no version check, and the command sends no version. The server parses each client message with exact keys (`hasKeys` in `packages/protocol/src/signaling.ts`) and answers anything else with `error` `bad-message` and close 1008 (`apps/server/src/signaling.ts`). The command logs the error and reconnects, with no end (`apps/cli/src/sender.ts`); only a refused `turnLinks` has a way back (FID-449, 0036). The other way round, a server message with a new field fails an older command's exact-key parse and is dropped with only a console warning (`packages/transfer/src/signaling-client.ts`). If that message is `joined`, the transfer never starts and nothing says why.
- The command already finds its signaling server at run time (0046). It sends `GET /signals.json` to the origin (`findSignaling` in `apps/cli/src/signaling.ts`) and falls back on the first entry of the bundled `apps/web/signals.json` only when fidant.se answers 404. The list's check is strict (`packages/transfer/src/signaling-list.ts`), so a new field in an entry stops older commands (0046, Consequences). On 2026-12-02, `curl -sI https://fidant.se/signals.json` showed 200, `content-type: application/json` and `cache-control: no-cache`.
- Before it sends, the command makes a `HEAD` reach check of the origin (`checkReach` in `apps/cli/src/reach.ts`) and then the `GET /signals.json` (`apps/cli/src/main.ts`). `fidant --browser` makes neither: it talks to no Fidant server.
- The handoff (`packages/protocol/src/handoff.ts`) already tolerates one older command: the page's `/drop` request is fire and forget, and an older command answers it 404 (`apps/web/src/lib/local-file.ts`, 0052). A change to `/session` or `/file` breaks either side, as 0042 says of its own change.
- `fidant --version` prints `version` in `apps/cli/package.json`, 0.1.0. Each release in the tap is that version (0050).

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
- **Read at run time, with no fallback.** A release that hasn't uploaded `/signals.json` yet, and the way back to the box (0023), would stop every command.
- **DNS or the CSP header.** Rejected in 0046.
