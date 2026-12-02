# 0048: Safari can't take a file from the command, and says so

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-577

This record amends 0040 (`0040-hand-a-file-from-the-command-to-the-send-page.md`) and 0042 (`0042-single-use-handoff-token.md`). Read these parts of 0040 with the replacements under Decision below: why it uses `http:` under "The CSP", what the end-to-end spec checks under "The leak checks", and the limit on how browsers behave against fidant.se under Consequences. Read these parts of 0042 with the replacements: the "For" cell of its chosen option, its section "Other users on the same machine", the sentence on what the spec checks under "The leak check", and its first and second Consequences. The Decision bullet "Everywhere else in 0042, in WebKit" covers the rest of 0042's wording about the page loading. This record doesn't change what counts as a leak (0001 and the records that amend it), only what the end-to-end spec checks in WebKit.

## Context

- 0040 chose `http://127.0.0.1` because "browsers count `http://127.0.0.1` as a secure context and don't block it as mixed content". WebKit does block it. From an `https:` page, it refuses `fetch` and `WebSocket` to `http://127.0.0.1`, `http://localhost` and `http://[::1]` before any request leaves the browser, and its console says the page "requested insecure content … This content was blocked and must be served over HTTPS". No header the command sends can change that.
- Seen on 2026-12-02 in Playwright's WebKit 27.2 on macOS and on Linux (the nightly's WebKit leg), in the system WebKit of macOS 27.2 through a `WKWebView`, and in Safari 27.2 against fidant.se, where the command printed that no browser took the file.
- In the same probes, Chromium 159 reached loopback from an `https:` page that isn't on loopback only once the `local-network-access` permission was granted, and Firefox reached it without asking.
- Before this record, a Safari user got "The file from the fidant command didn't arrive. Run the command again, or choose the file here.", and running the command again never helps.

## Options considered

| Option                                                                                                    | For                                                                                                                           | Against                                                                                                                            |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| The page tries the fetch and, when it fails in a WebKit browser, says Safari can't take the file (chosen) | Small. Nothing new on the wire. If WebKit ever allows loopback, the handoff works at once and the WebKit test fails to say so | Mentions Safari only for WebKit browsers, found by `navigator.vendor`. A command that stopped looks the same to the page in Safari |
| The page doesn't try in a WebKit browser                                                                  | No console error, and no wait                                                                                                 | Keeps refusing after WebKit changes, with nothing to tell us                                                                       |
| One message for every browser that names Safari                                                           | No browser check                                                                                                              | Longer, and tells Chrome and Firefox users about Safari                                                                            |
| A page the command serves on `http://127.0.0.1` that passes the file to fidant.se with `postMessage`      | Could work in Safari, and avoid Chrome's Local Network Access prompt                                                          | Not probed. The command serves HTML and JavaScript, a second tab, a click for Safari's popup blocker. FID-580 is for it            |
| HTTPS on loopback                                                                                         | No mixed content                                                                                                              | Needs a certificate the browser trusts, so a local CA on each machine                                                              |

## Decision

- **Instead of 0040's reason for `http:`:** browsers other than WebKit's count `http://127.0.0.1` as a secure context and don't block it as mixed content. WebKit browsers, Safari among them, block it, so `fidant --browser` doesn't work in them.
- The page still tries the fetch in every browser. When it fails in a browser whose `navigator.vendor` starts with "Apple", which every WebKit browser reports, the page says: "Safari can't take a file from the fidant command. Stop the command, then choose the file here, or run it again without --browser to send it from the terminal." Other browsers keep the existing `local` message.
- The command's `--help` says `--browser` isn't for Safari, and when no browser took the file in time it says Safari can't take it and to run `fidant` without `--browser`.
- **Instead of what 0040 and 0042 say the end-to-end spec checks:** in Chromium and Firefox it checks what they say. In WebKit `apps/e2e/tests/cli-handoff.spec.ts` checks instead that the page shows the Safari message, that the page took the token out of its address, that no page error but WebKit's blocked fetch appears, that the address's token appears nowhere in the sender's recorded traffic but in requests to the command, and that the token in the address still trades, so no page traded it.
- **Instead of 0042's "The token in the address dies as the page loads":** in other engines it dies as the page loads. In WebKit the page never trades it, so it works until the command stops, for example when the person stops it, after `--wait` (10 minutes by default) or after 5 refusals.
- **Instead of 0042's "its trade stops the command if it still runs":** in other engines the page's trade stops the command. In WebKit the page's trade never happens, so nothing stops the command with an error when someone else trades first. Only the command's closing line says someone else may have taken the file.
- **Instead of 0042's window "until the page loads" and its theft that "the page's own trade catches":** in other engines they hold. In WebKit the window lasts until the command stops.
- **Everywhere else in 0042, in WebKit:** read "until the page loads", "before the page loads", "before the page loaded" and "until the page has traded the token" as "until the command stops", and the page's trade as never reaching the command.
- **Instead of 0040's limit on how browsers behave against fidant.se:** Safari 27.2 against fidant.se blocks the handoff, as above. How Chrome and Firefox behave against fidant.se, with Local Network Access, Firefox's own rules for loopback, and private windows, is not verified (FID-520). The end-to-end spec runs only against `https://localhost`.

## Consequences

- Nothing new is sent, kept or logged. The page shows one more message, and the command prints one more sentence.
- A Safari user who runs `fidant --browser` waits for the page to fail, then picks the file or runs `fidant <file>`, which sends it from the terminal over WebRTC.
- In WebKit the address token stays usable until the command stops, which is why the Safari message tells the person to stop the command.
- If WebKit starts to allow loopback, the WebKit test fails because the page takes the file. Then the Safari special case goes: `blocksLoopback` in `apps/web/src/lib/local-file.ts` and its use in `apps/web/src/send/SendPage.tsx`, `localSafari` and the Safari sentences of the `technical` text in `apps/web/src/i18n/en.ts` and `sv.ts`, the `--help` line and timeout message in `apps/cli/src/main.ts`, the WebKit twin and skip in `apps/e2e/tests/cli-handoff.spec.ts` with their rows and sentence in `apps/e2e/README.md`, the `blocksLoopback` test in `apps/web/src/lib/local-file.test.ts`, the Safari sentences in the `/how/traces` explorer rows (`technical.explorer`) of `apps/web/src/i18n/en.ts` and `sv.ts`, the handoff section and the Safari qualifier in the shared-computer limit of `docs/how-fidant-works.md`, and a new record supersedes this one.
- FID-580 looks for a way to hand the file over that works in Safari.
