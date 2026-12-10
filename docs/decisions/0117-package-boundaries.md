# 0117: Boundaries of the transfer and protocol packages

- Status: Proposed
- Date: 2026-12-08
- Linear: FID-794
- Features: send, signaling

## Context

`packages/transfer` and `packages/protocol` grew feature by feature: bundles, request links, group requests, choice fields, recovery and the sender controller each added code. Nobody had looked at their shape as a whole. This record maps them as `main` has them at 59292910, names what is wrong, and decides a structure.

### Who imports the packages

- `@fidant/protocol` is imported by the server, the web client, the CLI and the e2e harness. Its `index.ts` re-exports its three modules.
- `@fidant/transfer` is imported by the web client, the CLI, the e2e harness and `spikes/werift` and `spikes/split-key`, which `pnpm check` typechecks. The server never imports it (`apps/server/package.json`).
- `protocol` imports nothing from `transfer`.

### The module map

"Run importers" leaves out tests. "Wire form" is a form both ends, or an end and the server, must agree on byte for byte, so a released CLI depends on it.

`packages/transfer`:

| Module            | Lines | What it does                                                                                                                                                                | Run importers                                                             | Wire form                                           |
| ----------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------- |
| base64url         | 66    | Strict unpadded base64url                                                                                                                                                   | web, cli; check, keys, link, peer, request                                | encoding under every format                         |
| bundle            | 319   | Bundle bytes (length, JSON manifest, items), BundleSink, readBundle                                                                                                         | web, cli, e2e; receive-file                                               | bundle manifest                                     |
| channel-open      | 81    | Waits out Chromium's stale "connecting" (FID-385)                                                                                                                           | send-file, receive-file                                                   | none                                                |
| check             | 66    | Safety number and fingerprint commit                                                                                                                                        | cli; peer                                                                 | safety number, commit hash                          |
| cli-floor         | 77    | `MINIMUM_CLI`, the `/cli.json` form, version compare                                                                                                                        | cli, web build, e2e                                                       | `/cli.json`                                         |
| file-name         | 54    | Safe name to save a file under                                                                                                                                              | web, cli                                                                  | none                                                |
| form              | 176   | Request form fields and the FORM body                                                                                                                                       | web, cli; send-file, receive-file, sender-controller                      | FORM body                                           |
| frames            | 719   | Header, per-frame AES-GCM, META, padding, END, ACCEPT, CREDIT, CHECK, `FRAME_VERSION`                                                                                       | web, cli; form, inbox, text-secret, bundle, peer, send-file, receive-file | frames, META, padding                               |
| inbox             | 176   | Ordered decrypt queue with a cap                                                                                                                                            | send-file, receive-file                                                   | none                                                |
| keys              | 165   | HKDF signal and file keys, sealed relayed signals                                                                                                                           | web, cli; peer, send-file, receive-file, sender-controller                | key derivation, sealed signal                       |
| link              | 59    | Recipient link `/r/<id>#<secret>` and its parsing                                                                                                                           | web, cli; keys, request, sender-controller                                | recipient link                                      |
| peer              | 1196  | One WebRTC connection per attempt: the signal payload format and version marker (lines 252–378), path and stats helpers, TURN fallback and recovery (`startPeer`, 530–1179) | web, cli; send-file, receive-file, sender-controller                      | peer signal payloads, version marker, channel label |
| receive-file      | 471   | Recipient side of the frame exchange                                                                                                                                        | web, cli; bundle                                                          | frame exchange                                      |
| receive-guards    | 204   | Recipient's answers to repeated joins and refusals (0031)                                                                                                                   | web, cli                                                                  | none                                                |
| request-pin       | 57    | Request page's sender-key pin                                                                                                                                               | web, cli                                                                  | none                                                |
| request           | 240   | Request link `/s/<id>#<pubkey>`, ECDH and HKDF, job key, fingerprint                                                                                                        | web, cli; request-pin, sender-controller                                  | request link, key exchange, job key                 |
| send-file         | 517   | Sender side of the frame exchange, and helpers both sides use                                                                                                               | web, cli; receive-file, bundle, sender-controller                         | frame exchange                                      |
| sender-controller | 912   | The shared sender wiring both senders run on                                                                                                                                | web, cli                                                                  | none (sends protocol's messages)                    |
| sender-fakes      | 286   | Fake signaling, peer and RTC for tests                                                                                                                                      | none (tests only)                                                         | none                                                |
| sender-state      | 998   | Pure per-recipient sender reducer                                                                                                                                           | web, cli; sender-controller                                               | none                                                |
| sha256            | 150   | Incremental SHA-256                                                                                                                                                         | frames, send-file                                                         | none                                                |
| signaling-client  | 218   | Reconnecting, typed `/signal` socket                                                                                                                                        | web, cli; sender-controller                                               | none (a client of protocol's messages)              |
| signaling-list    | 46    | Parses `/signals.json`                                                                                                                                                      | web, cli                                                                  | `/signals.json`                                     |
| text-secret       | 27    | Text item name, type and limits                                                                                                                                             | web, cli, e2e; bundle, sender-controller                                  | text item in the manifest                           |

`packages/protocol`:

| Module    | Lines | What it does                                                                                                                                                                             | Run importers                             | Wire form                                            |
| --------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------- |
| signaling | 716   | Message types and parsers, limits, refusal and error codes, the emailed-link fragment, address check, the name rule, ICE server parsing, and the server's log vocabulary (lines 107–150) | server, web, cli, e2e; 9 transfer modules | signaling messages, emailed-link fragment, name rule |
| handoff   | 160   | `fidant browser` paths, headers, tokens, ranges and pages                                                                                                                                | server, web, cli, e2e                     | handoff                                              |
| slack     | 22    | Slack client ID, redirect and install pages                                                                                                                                              | server, web, e2e                          | Slack OAuth (not the CLI's)                          |

Inside `transfer`, `receive-file` and `bundle` import each other, a cycle 0114 point 2 made when it put the bundle-only check in `receiveFile`. It is harmless in ESM.

### What is wrong

1. **The boundary is real but unwritten.** Every module sits where one rule puts it: `protocol` holds what the server parses or produces itself; `transfer` holds what the clients agree on among themselves, and the client code both senders share. Wire forms sit in both packages because the server must parse some of them and must never see the others. Nothing says so. `AGENTS.md`'s Layout lists 17 of the 24 transfer modules and misses base64url, bundle, cli-floor, file-name, form, request and signaling-list. Its Conventions, and 0055, name five forms a released CLI uses; the table above has about thirteen. That gap, not the packages' size, is why a reader can't find the wire formats.
2. **Two formats hide in larger modules.** `peer.ts` lines 252–378 define the sealed relay payloads and the version marker, which `FRAME_VERSION`'s comment points at, inside a 1,196-line connection module. `signaling.ts` holds the server's log vocabulary (`LoggedRefusal` at line 69 and lines 107–150: `UPGRADE_REJECT_REASONS`, `LogReason`, `LOG_EVENTS`, `LogFields`), which is not a wire form; the Slack install changed `signaling.ts` only for it.
3. **The frame layer depends on the connection.** `send-file.ts` and `receive-file.ts` import `peer.ts` only for the 4-line `assertFrameFits`.
4. **Two rules are written twice.** The link secret (43 base64url characters whose last 2 bits are zero) is `SECRET_PATTERN` in `signaling.ts` and another regex plus a decode check in `link.ts`. `equalBytes` is in both `frames.ts` and `send-file.ts`.

What the issue suspected but does not hold:

- **Oversized modules.** `sender-state` is one pure reducer, 280 of its lines the transition table's comment. `sender-controller` is one wiring closure. `frames` is one format with an 80-line spec comment. `peer.ts` is helpers plus one 650-line state machine; splitting that machine would put the recovery paths at risk for little gain. `signaling.ts`'s churn (38 commits since 1 November) is each signaling feature adding a message, its parser and a log event; a split would not touch fewer files per feature.
- **Dead code.** Every module has run importers except `sender-fakes`. No export is unused everywhere. About 70 exports are used only by their own module and its tests, which is normal for test hooks and types in signatures. `bundleOf` is runtime code only tests call; it stays as the reference builder.
- **Test code shipped.** `sender-fakes` is never shipped. The CLI tarball is bundled by esbuild from `apps/cli/src/main.ts` and the web build from its own entry, so neither contains it, and `apps/cli/src/parity.test.ts` fails when a non-test file imports it.

Moving a file has a cost a module map hides. 30 accepted records cite `packages/{transfer,protocol}/src/*.ts` paths, and records are never rewritten. `docs/how-fidant-works.md` names 25 transfer paths, which `transfer-paths.test.ts` checks, and `parity.test.ts` reads four of these files by path, and `transfer-paths.test.ts` reads `signaling.ts` by path for `LogFields`.

## Options considered

No option changes bytes on the wire, so none needs a new CLI version or a higher `MINIMUM_CLI`: moving code between files or packages leaves every message, frame, link and handoff as it is.

### A. Write the rule down

State the boundary in `AGENTS.md`, replace its stale module list, and list every form a released CLI uses with its file. One pull request of about 20 lines, which needs a maintainer's approval because it touches `AGENTS.md`. It fixes problem 1 only.

### B. Write the rule down, and give each hidden format its own file

A, plus four small moves inside each package: the peer signal format out of `peer.ts`, the log vocabulary out of `signaling.ts`, `assertFrameFits` and one `equalBytes` into `frames.ts`, and one definition of the link secret. Five pull requests, about 300 changed lines, mostly moves. The protocol step changes no import outside the package, because `index.ts` re-exports. Each transfer step changes one or two test imports. It fixes problems 1 to 4.

### C. Every wire format into protocol

Move frames, form, bundle, text-secret, link, request, keys, check, signaling-list and cli-floor, and their dependencies base64url and sha256, about 2,100 lines, into `protocol`. About 119 import lines in apps and spikes and 25 paths in docs change, over 6 to 10 pull requests. Protocol's single index would pull Web Crypto code into the server's imports, and so into the signaling image's inputs, unless protocol also gets subpath exports. It breaks the server rule above, and 30 records' citations go stale.

### D. Subfolders in transfer, or a new package for the wire forms

For example `src/wire/`, `src/send/` and `src/receive/`, or a `@fidant/wire` package. About 187 import lines in apps and spikes and 118 relative imports change. A new package fails `AGENTS.md`'s rule that a package needs a second consumer, since it would have the same consumers as `transfer`. It moves a lot and draws no boundary the server rule doesn't already draw.

## Decision

Option B.

1. **The rule.** `@fidant/protocol` holds what the server parses or produces itself: signaling messages and their limits, the handoff, Slack, the server's log vocabulary, the emailed-link fragment and the rules the server checks. `@fidant/transfer` holds what the clients agree on among themselves, one module per wire form, and the client code both senders share. A static file the server only serves, such as `/signals.json` or `/cli.json`, is a form between the pages and the CLI, so its module (`signaling-list`, `cli-floor`) is in `transfer`. Code that one app alone uses stays in that app. A new feature's code goes where this rule puts it, and a new wire form gets a module of its own.
2. **The list of forms a released CLI uses** lives in the header of `packages/transfer/src/cli-floor.ts`, next to `MINIMUM_CLI`, with the file of each form, so whoever changes a form or raises the floor finds it there. `AGENTS.md` points to it instead of naming forms itself, so the list changes without a maintainer's approval.
3. **Four moves, one pull request each**, none of which changes bytes on the wire, `FRAME_VERSION`, the CLI's version or `MINIMUM_CLI`:
   - FID-797: the peer signal format (`peer.ts` lines 252–378) and the data channel's label (`CHANNEL_LABEL`, line 100) move to `packages/transfer/src/peer-signal.ts`.
   - FID-798: the server's log vocabulary (`LoggedRefusal` and `signaling.ts` lines 107–150) moves to `packages/protocol/src/server-log.ts`, re-exported by `index.ts`.
   - FID-799: `assertFrameFits` moves to `frames.ts`, and `send-file.ts`'s copy of `equalBytes` goes, so the frame exchange no longer imports `peer.ts`.
   - FID-800: protocol exports one link-secret check, and `link.ts` and `keys.ts` use it.
4. **FID-801**, after the four moves: `AGENTS.md`'s Layout states the rule and replaces its module list, `cli-floor.ts` gets the list of forms, and this record is set to Accepted.

Not done: splitting `startPeer`, `sender-state` or `sender-controller`; breaking the `bundle` and `receive-file` cycle; moving the helpers `receive-file` takes from `send-file`; moving `sender-fakes`; moving `cli-floor`, `signaling-list` or `handoff` across packages, since each already fits the rule.

## Consequences

- A reader finds each wire form in a file named for it, and the full list in one place next to the floor that guards it.
- No step needs a new CLI release or a higher floor, and released CLIs keep working.
- Accepted records that cite the old paths, such as `peer.ts` for the signal format, stay as they are, because records are never rewritten. The pull request of each move updates `docs/how-fidant-works.md` and the code comments that name the old path; readers of an older record find the code by its name.
- `apps/cli/src/parity.test.ts` reads `sender-state.ts`, `signaling.ts`, `sender-controller.ts` and `peer.ts` by path, and `packages/protocol/src/transfer-paths.test.ts` imports `LOG_EVENTS` from `signaling.ts` and reads `LogFields` in it by path. FID-797 and FID-798 keep the parts these tests read in place, or change the tests in the same pull request; FID-798 changes `transfer-paths.test.ts`.
- This record stays Proposed until FID-801 sets it to Accepted. Until then a pull request that changes the code it describes may correct it.
