# 0045: Safari can't take a file from the command, and says so

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-577

This record amends 0040 (`0040-hand-a-file-from-the-command-to-the-send-page.md`). Read these parts of 0040 with the replacements under Decision below: why it uses `http:` under "The CSP", what the end-to-end spec checks under "The leak checks", and the limit on how browsers behave against fidant.se under Consequences.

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
- The page still tries the fetch in every browser. When it fails in a browser whose `navigator.vendor` starts with "Apple", which every WebKit browser reports, the page says: "Safari can't take a file from the fidant command. Choose the file here, or run the command without --browser to send it from the terminal." Other browsers keep 0040's message.
- The command's `--help` says `--browser` isn't for Safari, and when no browser took the file in time it says Safari can't take it and to run `fidant` without `--browser`.
- **Instead of what 0040 says the end-to-end spec checks:** `apps/e2e/tests/cli-handoff.spec.ts` sends the handed file in Chromium and Firefox. In WebKit it checks instead that the page shows the Safari message, that no page error but WebKit's blocked fetch appears, and that the token in the address still trades, which shows nothing reached the command.
- **Instead of 0040's limit on how browsers behave against fidant.se:** Safari 27.2 against fidant.se blocks the handoff, as above. How Chrome and Firefox behave against fidant.se, with Local Network Access, Firefox's own rules for loopback, and private windows, is not verified (FID-520).

## Consequences

- Nothing new is sent, kept or logged. The page shows one more message, and the command prints one more sentence.
- A Safari user who runs `fidant --browser` waits for the page to fail, then picks the file or runs `fidant <file>`, which sends it from the terminal over WebRTC.
- If WebKit starts to allow loopback, the WebKit test fails because the page takes the file. Then the Safari message and this record's limit go.
- FID-580 looks for a way to hand the file over that works in Safari.
