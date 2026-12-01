# 0041: Sending from the command line

- Status: Accepted
- Date: 2026-12-01
- Linear: FID-519

This record covers FID-519 (the command sends over WebRTC) and FID-522 (its menu). It amends the invariant "Keys live only in the URL fragment or in browser memory" in `AGENTS.md`; the replacement is under Decision.

## Context

- 0040 lets `fidant --browser <file>` hand a file to the send page in the sender's own browser. That needs a browser on the machine that has the file. A file on a server reached over SSH, a CI job (FID-518) and an AI agent (FID-256) have none.
- The send page's sender is browser code, but most of it never touches the page: the link, the signal sealing, the frames, the SHA-256, the sender reducer and the file loop with its backpressure only need WebCrypto, `TextEncoder` and a data channel. Node 26 has the first two. Only the peer connection (`RTCPeerConnection`) is missing.
- The server already accepts a signaling socket with no `Origin` header (`sameOrigin` in `apps/server/src/signaling.ts`), so a sender that isn't a page needs no server change.

## Options considered

| Option                                                    | For                                                                                                                                                     | Against                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Only the browser handoff (0040)                           | No new dependency.                                                                                                                                      | No SSH, CI or agents.                                                                                                                                                                                                                                                                                                                                          |
| `werift` (pure TypeScript WebRTC)                         | No native code.                                                                                                                                         | Its API isn't the browser's, so `peer.ts` would need a large adapter or a fork, and two peers would drift.                                                                                                                                                                                                                                                     |
| `node-datachannel` 0.33.6, its `polyfill` export (chosen) | libdatachannel behind the browser's `RTCPeerConnection` API, so `peer.ts` runs unchanged with the class injected. Prebuilt binaries, no install script. | Native code in the command. The polyfill has no `generateCertificate`, ignores `setLocalDescription()` without arguments, can't `restartIce()` and ignores `setConfiguration()`: `apps/cli/src/rtc.ts` fills the first two. Without the last two, the relay fallback is a new join instead of an ICE restart, and there is no recovery after a drop (FID-533). |
| A second sender written for the command                   | No shared code to keep browser-neutral.                                                                                                                 | Two implementations of the protocol and its security checks.                                                                                                                                                                                                                                                                                                   |

## Decision

- The transfer core moves to `packages/transfer` (`@fidant/transfer`): the link, keys, check, frames, SHA-256, inbox, channel opening, file sending, peer, sender reducer, signaling client and text secret. `apps/web` and `apps/cli` both import it. The signaling client takes its address from its caller; the page's default stays in `apps/web/src/lib/signaling-list.ts`. `peer.ts` takes an optional `rtc` class; without it the page uses the browser's, as before.
- `apps/cli` gets the `node-datachannel` polyfill behind `apps/cli/src/rtc.ts`, pinned at 0.33.6. `packages/transfer` never depends on native code.
- `fidant <file>` is the sender. In an interactive terminal it opens a menu (relay, recipients, start, live status) in the terminal's alternate screen. Each recipient's link goes to the system clipboard when the sender asks (`c`), or on screen after the sender presses `s`, until they press `s` again or move on. When the menu closes, the scrollback keeps names and outcomes, never a link. Without a terminal, or with `-y`, it prints one link on stdout and its status on stderr. Whether and how links may be printed for scripts is FID-516's decision.
- The command hosts as the page does with its relay box unticked (`turn` false), so every attempt starts direct, with STUN only, and makes no TURN allocation (0019). When an attempt stalls (0036) and the run allows the relay, the command answers the ask at once, as the page does with its box ticked: it hosts again with the link in `turnLinks` and refuses the waiting attempt with "turn", and the recipient's page joins again. The page adds TURN to the stalled connection and restarts ICE; the polyfill can't, so the new attempt's connection gets the TURN servers of its join from the start. That costs one more join than the page's restart. A server from before 0036 that refuses `turnLinks` drops the grants, as on the page (FID-449). With the relay refused, the command never offers a relay candidate, and a stalled attempt runs into its deadline.
- Before it starts, the command checks that the origin answers over HTTPS, so a wrong address or an untrusted certificate gets a message instead of a socket that keeps reconnecting.
- The page and the command stay on par: a change to how a file is sent lands in both, or in `apps/cli/src/parity.ts` as a gap with its issue (`AGENTS.md`, "Feature parity"), which `apps/cli/src/parity.test.ts` enforces.
- The invariant in `AGENTS.md` now reads: keys live only in the URL fragment, in browser memory, or in the memory of the `fidant` command on the sender's own machine, which, like the page, hands a link only to the sender.

## Consequences

- What the server sees doesn't change: the command sends the page's `host` (with `turnLinks` after a granted stall), `relay`, `refuse` and `path` messages, sealed the same way. It sends no `Origin` header, which the server already accepts.
- New traces, all on the sender's machine:
  - The command line in shell history and, while it runs, in the process list, which other users of the machine can read: the file's path and every `--to` name.
  - The system clipboard holds a link, key included, after `c`, until something else is copied. A clipboard manager can keep it longer.
  - Without the menu, the printed link is in the terminal's scrollback and wherever stdout goes.
  - The names and outcomes the menu prints when it closes.
- The recipient's side is the unchanged receive page, so a command and a page of different frame versions refuse each other as two pages do.
- Gaps the command has today, each with its issue: no recovery after a drop, and a relay fallback that takes a new join instead of an ICE restart (FID-533), no resume tokens (FID-534), no relay asked per link: the run's choice answers every ask (FID-535), no secret text (FID-536), no safety number (FID-517), the signaling address of the pages' list, the sender's name and the file type (FID-537).
- `node-datachannel` runs native code with the sender's files and keys. Moving its pin is a reviewed pull request, like any dependency, and FID-521 decides how a shipped command is built and signed.
