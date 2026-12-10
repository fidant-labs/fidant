# 0099: Confirm a handed file on the page

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-570
- Features: handoff

This record decides the planted file that 0047 (`0047-handoff-review-fixes.md`) accepts "until FID-570 decides". FID-724 built it. It amends 0040 (`0040-hand-a-file-from-the-command-to-the-send-page.md`), 0047, 0048 (`0048-safari-cant-take-the-handoff.md`) and 0085 (`0085-handoff-reads-the-file-in-ranges.md`), which stay Accepted. Read them with the replacements under "What it amends" below. It changes nothing in what counts as a leak (0001 and the records that amend it).

## Context

- `fidant browser <file>` opens `https://fidant.se/send/file#local=<port>.<token>`. The page trades the token at `127.0.0.1:<port>` and opens the hold. Before this record, the file became the page's file as soon as the hold answered with its name and size (0040, 0042, 0085; `apps/web/src/send/SendPage.tsx`).
- Another user of the same computer can run a listener of their own on 127.0.0.1 that answers `/session`, `/hold` and `/file` as the CLI does, and get the person to open the send page with `#local=<their port>.<their token>`, for example as a link. Before this record, the page then showed their file as chosen, with their name and bytes, and sent it if the person went on (0047). The single-use token of 0042 doesn't stop it, since that user made the token.
- In WebKit browsers such as Safari the page can't reach any listener on 127.0.0.1, so no file arrives there (0048).
- The page can't learn which operating-system user runs a listener on 127.0.0.1, and nothing in the address can come only from the person's own CLI: the other user makes their own.
- `fidant send <file>`, which sends the file itself without a browser, has no handoff, so this risk doesn't touch it.
- Verified transfers (BankID, planned) would put the person's identity on whatever the page sends, which makes a planted file worse than a file the person merely didn't mean to send.

## Options considered

| Option                              | For                                                                                                                                                                                                        | Against                                                                                                                                                                                                                                                               |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A code from the CLI's terminal      | The CLI prints a short code in its own terminal, never in the address, the person types it on the page, and the listener proves it knows it. Someone who only opened a planted link has no code to type.   | A step on every handoff. A change to the handoff, so the floor rises and the CLI must follow. The other user can send the code with the link, so it still rests on the person noticing that something is off.                                                         |
| A confirmation on the page (chosen) | Before the file becomes the page's file, the page says that the CLI on this computer handed over this name and size, and asks the person to take it or choose another. Page only, no protocol change.      | It proves nothing about the listener. It stops only a person who reads it and didn't just run `fidant browser`.                                                                                                                                                       |
| Pair the CLI with the browser once  | A key in the person's config directory, readable by them only, and in the page's storage; each handoff the listener proves it holds the key. The only option that proves the listener is the person's own. | A key stored in the browser's profile, which the Invariants allow only as an exception, so it needs its own record that amends 0001. A pairing flow, and pairing again in every browser and profile. More code than the older of two ways to send from the CLI earns. |
| Accept the risk for good            | No work. It needs a shared computer, a link the person is tricked into opening and the person going on to send, and Safari and `fidant send <file>` are not affected.                                      | The page shows "File chosen" for a file the person never chose, with nothing to make them stop, and verified transfers would sign it.                                                                                                                                 |

## Decision

The page asks the person to confirm a handed file before it takes it.

- When the hold opens and the page has the file's name and size, the page first checks them as it checks a picked file's. When the check refuses the file, the page shows its error, sends the drop (0085's point 9) and asks nothing.
- Otherwise the page asks. It says that the CLI on this computer handed over this file, shows its name and size, says to take it only if the person just ran `fidant browser` for it and that the page can't tell if someone else handed it over instead. It offers two choices: take the file, or choose another.
- Take the file: the file becomes the page's file, as a picked one does. The page reads no range of it before this.
- Choose another file: the page sends the drop, and focus goes to its picker.
- The person acts in another way while the page asks: picking a file, adding a secret or a link or starting a new send drops the handed file, as it does before the hold opens (0052).
- The hold is lost while the page asks, because the CLI stopped: the question goes, and the page says that the CLI stopped, as when it loses a file it took.
- The page closes while it asks: the hold closes, and the CLI ends as "handed", with exit 0.
- Nobody answers: the question has no time limit. The CLI stopped counting `--wait` when the hold opened, so it runs until the person answers, closes the page or stops it.
- The CLI doesn't change. It still says it handed the file over when the hold opens, before the person answers. Nothing new is sent, kept or logged, so the CLI's version and floor stay.
- Parity: the confirmation is on the page only. `fidant send <file>` sends the file itself and has no handoff to plant into, so `apps/cli/src/parity.ts` gets no gap.

### What it amends

- 0040, step 7 under "The handoff", as 0085 replaced it, "The page treats the handed file as the chosen file: an object with the sent name, no type and the sent size, which reads its bytes from the command range by range (0085), checked like a picked file's name.": "The page checks the handed file's name and size like a picked file's and asks the person whether to take it. Once they take it, the page treats it as the chosen file: an object with the sent name, no type and the sent size, which reads its bytes from the CLI range by range (0085, 0099)."
- 0047, the row "Another user who plants a file", which 0048 replaced in part for WebKit, in full: "Nothing stops them for sure: the page asks the person first. Another user of the same computer can run a listener of their own on 127.0.0.1 that answers `/session`, `/hold` and `/file` as the CLI does, and get the person to open `https://fidant.se/send/file#local=<their port>.<their token>`, for example as a link. The page then shows the name and size that listener gave, says to take the file only if the person just ran `fidant browser` for it and that it can't tell if someone else handed it over instead, and reads no byte of it until they take it (0099). This proves nothing about the listener: if the person takes the file and goes on, the page sends that user's file, and that user picks its name. The single-use token of 0042 doesn't stop it, since that user made the token. In WebKit browsers the page can't reach that listener, so no file arrives and the page shows the Safari message (0048)."
- 0047, its Consequence on planting a file, which 0048 limited to other engines than WebKit, in full: "In browsers other than WebKit's, other users of the same computer can make the person's send page ask about a file of theirs, as the row above says. The page takes it only if the person says so, and can't tell them whose file it is (0099)."
- 0048, under Decision, the bullet on 0047's "The person's page then shows 'File chosen' with that user's file name and bytes" and its Consequence, in full: the two replacements of 0047 above, which keep what it says of WebKit.
- 0085, point 1, "An open hold is the moment the page took the file: the command prints its "Handed the file…" line then and stops its `--wait` timer.": "An open hold is the moment the CLI counts the file as handed over: it prints its "Handed the file…" line then and stops its `--wait` timer. The page takes the file only once the person says so (0099)."
- 0085, point 9, "The page sends it when the person acts while the trade or the opening of the hold is under way, or when the hold opened but `takesHandoff` refuses the file.": "The page sends it when the person acts while the trade or the opening of the hold is under way or while the page asks about the file, choosing another file included, or when the hold opened but `takesHandoff` or the page's file check refuses the file (0099)."
- 0085, its replacement of 0057's row for code 0, "With `--browser`, the page took the file and then let go of it (0085).": "With `fidant browser`, the page opened the hold and then closed it without a drop: it let go of the file it took, or the person closed the page while it asked (0099)."
- 0085, its replacement of 0078's second Consequence, "A person who picks another file, adds a link or starts a new send on the page while the hold is opening gets the warning too, though nobody else took anything": "A person who picks another file, adds a link or starts a new send on the page while the hold is opening or while the page asks, or who answers the question with another file, gets the warning too, though nobody else took anything (0099)".
- 0085, Consequences, "What the command does", "The handed line still prints when the page takes the file.": "The handed line prints when the hold opens, before the person answers the page's question (0099)."
- 0085, Consequences, "Security", "The checks on `Host` and `Origin`, the CSP, the theft cases of 0042 and 0048 and the planted file of 0047 stay as they are, with the replacements above.": "The checks on `Host` and `Origin`, the CSP and the theft cases of 0042 and 0048 stay as they are, with the replacements above. The page now asks before it takes a planted file (0099)."

## Consequences

- A planted file no longer shows as chosen without a word: the person meets a question about a CLI they didn't run, and the page takes nothing until they answer.
- It proves nothing about the listener. A person who just ran `fidant browser` and then opens a planted address, or who takes the file without reading, and goes on, still sends the other user's file. The other user picks the name, so it can match the file the person expects. Only pairing the CLI with the browser would close that, and this record doesn't choose it.
- Every handoff gets one more click.
- A drop after the hold opened makes the CLI's last line warn that the file had started to go out (0078, 0085). After "Choose another file" the page read no range, but the line already says "if you didn't choose something else on the page", which covers it, so it stays as it is.
- A CLI whose page nobody answers keeps running, with its "Handed the file…" line already printed, though the page hasn't taken the file.
- In WebKit browsers such as Safari the page gets no handed file (0048), so it shows no confirmation.
- `docs/how-fidant-works.md` ("Handing a file from the CLI", "What Fidant doesn't protect against") and the `/how/cli` text describe the confirmation and what it doesn't prove.
