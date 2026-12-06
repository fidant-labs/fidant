# 0098: Confirm a handed file on the page

- Status: Proposed
- Date: 2026-12-06
- Linear: FID-570

This record decides the planted file that 0047 (`0047-handoff-review-fixes.md`) accepts "until FID-570 decides". It amends no record: 0047's row "Another user who plants a file" and its Consequence stay true until the confirmation below is built.

## Context

- `fidant --browser <file>` opens `https://fidant.se/send/file#local=<port>.<token>`. The page trades the token at `127.0.0.1:<port>`, opens the hold, and the file becomes the page's file as soon as the hold answers with its name and size (0040, 0042, 0085; `apps/web/src/send/SendPage.tsx`).
- Another user of the same computer can run a listener of their own on 127.0.0.1 that answers `/session`, `/hold` and `/file` as the command does, and get the person to open the send page with `#local=<their port>.<their token>`, for example as a link. The page then shows their file as chosen, with their name and bytes, and sends it if the person goes on (0047). The single-use token of 0042 doesn't stop it, since that user made the token.
- In WebKit browsers such as Safari the page can't reach any listener on 127.0.0.1, so no file arrives there (0048).
- The page can't learn which operating-system user runs a listener on 127.0.0.1, and nothing in the address can come only from the person's own command: the other user makes their own.
- `fidant <file>`, which sends the file itself without a browser, has no handoff, so this risk doesn't touch it.
- Verified transfers (BankID, planned) would put the person's identity on whatever the page sends, which makes a planted file worse than a file the person merely didn't mean to send.

## Options considered

| Option                                 | For                                                                                                                                                                                                              | Against                                                                                                                                                                                                                                                                   |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A code from the command's terminal     | The command prints a short code in its own terminal, never in the address, the person types it on the page, and the listener proves it knows it. Someone who only opened a planted link has no code to type.     | A step on every handoff. A change to the handoff, so the floor rises and the command must follow. The other user can send the code with the link, so it still rests on the person noticing that something is off.                                                         |
| A confirmation on the page             | Before the file becomes the page's file, the page says that the fidant command on this computer handed over this name and size, and asks the person to take it or choose another. Page only, no protocol change. | It proves nothing about the listener. It stops only a person who reads it and didn't just run `fidant --browser`.                                                                                                                                                         |
| Pair the command with the browser once | A key in the person's config directory, readable by them only, and in the page's storage; each handoff the listener proves it holds the key. The only option that proves the listener is the person's own.       | A key stored in the browser's profile, which the Invariants allow only as an exception, so it needs its own record that amends 0001. A pairing flow, and pairing again in every browser and profile. More code than the older of two ways to send from the command earns. |
| Accept the risk for good               | No work. It needs a shared computer, a link the person is tricked into opening and the person going on to send, and Safari and `fidant <file>` are not affected.                                                 | The page shows "File chosen" for a file the person never chose, with nothing to make them stop, and verified transfers would sign it.                                                                                                                                     |
