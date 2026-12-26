# 0189: Several secrets on one link

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-917
- Features: send, cli, relay, cli-release

This record amends 0110 (`0110-one-send-page.md`), 0111 (`0111-every-send-a-bundle.md`), 0134 (`0134-cli-request-file-fields.md`), 0146 (`0146-cli-receive.md`), 0153 (`0153-web-client-router.md`), 0167 (`0167-sealed-relay-grant-on-known-hosts.md`) and 0176 (`0176-wait-for-a-slow-direct-route.md`), and it adds a prompt per secret to 0054 (`0054-send-a-secret-from-the-command.md`): read the sentences that "Replacements" below lists with those replacements, from this record's merge. It changes nothing in what counts as a leak.

## Context

- A link holds up to 10 items, at most one of them a secret (0110). Someone who hands over a user name, a password and a recovery code has to make three links or paste all three into one box.
- The limit is only in our own checks. The bundle's manifest lists items in any mix, and an answer to a request with several text fields already carries several texts (0107, 0129).
- A receiver released before this record refuses a send with two secrets as invalid data. The CDN serves everyone the current receive page, but an installed CLI stays as it is until its user upgrades it.
- 0167 left one gap open until the CLI's floor rises: an offer without the relay line. The line landed after CLI 0.27.0, so no released CLI sends it.
- The send page's script is 304,991 bytes on `main` (`pnpm lighthouse`, three passes), 9 bytes under its limit.

## Options considered

### How the CLI takes several secrets

| Option                                                                                     | For                                                                      | Against                                                                                                                  |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| **A. `--secret` once per secret, each typed at its own prompt. A pipe holds one. Chosen.** | Nothing new to learn, and no guess about what a pipe's line breaks mean. | A script can't send several secrets.                                                                                     |
| B. A pipe holds several, split at NUL bytes or at a marker                                 | Scripts can send several.                                                | A secret can hold any line break, so only NUL is safe, and few programs write it. A wrong split sends one secret as two. |
| C. Read each secret from a file or a file descriptor (`--secret-file`)                     | Scripts can send several.                                                | It puts secrets in files, which 0054 avoided.                                                                            |

B or C can be added later if someone asks for it.

### How the recipient tells them apart

| Option                                                      | For                                                                | Against                                                                                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| **A. Numbers, in the order the sender added them. Chosen.** | The sender's page shows the same numbers. Nothing new on the wire. | The sender has to say which number is what.                                                                                          |
| B. A label per secret, typed by the sender                  | Says what each is.                                                 | One more field for each secret, and a new thing to send and to escape. A request with text fields already gives each secret a label. |

### The floor

| Option                                                                     | For                                                           | Against                                                                        |
| -------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **A. Raise `MINIMUM_CLI` to 0.28.0, the version that ships this. Chosen.** | No CLI in use refuses two secrets, and 0167's gap closes too. | Everyone with an older CLI must upgrade before they can use it with fidant.se. |
| B. Leave the floor and warn the sender                                     | Nobody has to upgrade.                                        | The sender can't know whether the recipient uses an old CLI.                   |

## Decision

1. **The items.** A send carries 1 to 10 items, any of them a secret. The files go first, then the secrets in the order the sender added them. `BundleSink` checks each secret's size as before and no longer counts them.
2. **The send page.** "Add secret" adds a box for each secret. While the last box is empty it only moves focus there. With several boxes, each is labelled "Secret 1", "Secret 2" and so on. An open box counts as an item, and a box still empty goes when the first link is made.
3. **The receive page.** It shows each secret in its own box with its own Copy, under the same numbers, and says that the secrets aren't saved anywhere. When no file came with them, it says that the secrets are here instead of that a download is complete. A lone secret looks as before.
4. **`fidant send`.** `--secret` may be given several times. The CLI then asks for each at its own prompt, "Secret 1 of 3", which first drops what is still coming in from a paste at the one before it. A pipe or a file holds one secret, so more than one `--secret` without a terminal ends with exit 2 before anything is read. `fidant submit` still fills every text field from one `--secret`, and a repeated one changes nothing.
5. **`fidant receive`.** Several secrets are shown under the lines `Secret 1:`, `Secret 2:` and so on, or saved as `secret-1.txt`, `secret-2.txt` and so on. One secret is shown and saved as before.
6. **Padding.** A secret sent alone still takes exactly one CHUNK. Several secrets, like a secret with files, show their total size roughly.
7. **Answers to requests don't change.** They have a label per field. `fidant request` now ends a reply with more texts than its form has as `mismatch`, because the shared check no longer refuses it first.
8. **The version.** `apps/cli` and `MINIMUM_CLI` go to 0.28.0. `FRAME_VERSION` stays, because the frames don't change.
9. **An offer without the relay line counts as `off`**, as 0167 recommended for this occasion. The code that let such an offer use the recipient's relay goes. Such an offer doesn't say that the sender uses no relay either, so a route that can't be told stays unnamed (0181), as with an offer that allows the relay.
10. **The script limit** for `/send`, `/how` and `/apps/cli` in `apps/web/lighthouserc.json` goes from 305,000 to 310,000 bytes.
11. **The CLI's 3 s wait on a slow direct route stays** (0176). FID-984 was closed without a change, because the library the CLI uses doesn't say that checks arrive. `apps/cli/src/parity.ts` lists it with no issue and says that we live with it.

### Replacements

| Record                                      | Where it says                                                                                                                                 | Read                                                                                                                                                                           |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0054, Decision                              | The prompt "Secret (not shown; Enter sends it, paste keeps line breaks):" and "A piped secret always gets one printed link"                   | The same for one `--secret`. With several, a prompt for each, and no pipe (point 4).                                                                                           |
| 0110, Decision 6                            | "A send carries up to 10 items, at most one of them a secret, on one link." and "at most 10 items, at most one secret, and sizes that add up" | Up to 10 items, any of them a secret (point 1).                                                                                                                                |
| 0110, Consequences                          | "a bundle with a secret and files shows its total size roughly"                                                                               | So does a bundle with several secrets (point 6).                                                                                                                               |
| 0111, Decision 3                            | "it still goes in exactly one CHUNK, and its length doesn't show"                                                                             | That holds for a secret sent alone (point 6).                                                                                                                                  |
| 0134, Decision 3                            | "More than one text (`BundleSink`)" ends as `invalid`                                                                                         | It ends as `mismatch` (point 7).                                                                                                                                               |
| 0146, Context                               | "The bundle may hold 1 to 10 items, at most one of them a secret."                                                                            | Any of them a secret (point 1).                                                                                                                                                |
| 0146, Decision 6                            | "A secret follows 0143: shown when stdout is a terminal and no folder is named, otherwise saved as `secret.txt`."                             | The same for one secret. Several are numbered (point 5).                                                                                                                       |
| 0153, Consequences                          | "the budget it shares with `/how` and `/apps/cli` in `apps/web/lighthouserc.json` rises to 305 000"                                           | 310 000 (point 10).                                                                                                                                                            |
| 0167, Decision 3                            | "An offer without the line is an older sender's. The recipient then does what 0097 and 0106 say."                                             | The recipient does what it does on `off` (point 9).                                                                                                                            |
| 0167, "Older peers", the row "Older sender" | "The offer has no line, so the relay works as before."                                                                                        | An older CLI stops at start below the floor. An older open page's offer counts as `off`: the recipient adds no relay, and the sender's own relay can still carry the transfer. |
| 0167, Consequences                          | "With a sender from before this record, the first of those doesn't hold yet"                                                                  | It holds with every sender (point 9).                                                                                                                                          |
| 0176, Consequences                          | "`apps/cli/src/parity.ts` lists the CLI's gap."                                                                                               | It lists it as one we live with (point 11).                                                                                                                                    |

## Consequences

- Every CLI before 0.28.0 stops at start with the way to upgrade. A run that is already going, such as an open 0.27.0 menu or a waiting `fidant receive`, goes on, and does what the older open pages below do.
- The new floor reaches fidant.se with the merge, and the CLI's own release is a separate run, `cli-release.yml`. If that run fails, every CLI user is stopped with nothing to upgrade to until it is re-run.
- A plain revert can't pass: the release refuses a version below the one in the tap (`releasePlan` in `apps/cli/scripts/formula.ts`). A rollback reverts the code and releases it as 0.28.1 or later. It raises `MINIMUM_CLI` to that version too, because 0.28.0 can send several secrets, which the reverted code refuses.
- A receive page opened before the release refuses a send with several secrets as invalid data until it is reloaded.
- A send page opened before 0167's release allows the recipient no relay of its own until it is reloaded.
- Anyone who can see the encrypted traffic learns the rough total size of several secrets. With one per link, each length stays hidden. /how says so.
- A script that has several secrets to send makes one link for each, or puts them in one text.
- The send page's script grows by about 0.7 kB, which leaves about 4.3 kB under the new limit.
