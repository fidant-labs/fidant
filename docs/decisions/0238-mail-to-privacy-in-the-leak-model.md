# 0238: Mail to privacy@fidant.se in the leak model

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1008
- Features: pages, leaks

This record amends 0001 (`0001-e2e-tests-and-leak-model.md`) and 0041 (`0041-send-from-the-command-line.md`) on top of 0043 (`0043-relay-share-per-address.md`): read 0001's classes C, K and M and one sentence of 0041 with the rows under "Replacements" below, from the merge of FID-1008's first pull request. It merges as Proposed, with the text it describes. It is Accepted once David has decided the two questions under "Left to David".

## Context

- The privacy page asks people to mail questions about privacy and their data to `privacy@fidant.se`. The MX records of `fidant.se` point to Proton (`apps/infra/src/config.ts`), so Proton receives and keeps that mail.
- Someone who writes there can put a link with its key, a file, a file name or a secret in the mail. It then reaches us and Proton. The leak model, the list of exceptions and the site's text named only mail to `limit@relay.fidant.se` (0043), so "What we never get" on the privacy page was untrue.
- Proton's [privacy policy](https://proton.me/mail/privacy-policy) says that it scans mail from other services in memory, encrypts it before it writes it to disk, and stores data in Switzerland, Germany or Norway. So Proton can read such a mail as it arrives, unless its sender encrypted it. After that, it says, it can't read the content, but has access to the subject and the names of attachments.
- There is no rule for when we delete the mail.

## Options considered

| Option                                                                                              | For                                                             | Against                                                                                         |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| A. Say what is true, and ask people not to put a link, a file name or a secret in the mail (chosen) | Nothing to build. People can still ask us about their data.     | The exception exists, and rests on what people write.                                           |
| B. Receive the mail in Amazon SES in Stockholm, as for `limit@relay.fidant.se`                      | One mail provider fewer, storage in Sweden and a deletion rule. | AWS can read it, and answering from there has to be built. Moving the mail is David's decision. |
| C. Take the address away                                                                            | No exception.                                                   | Leaves no way to ask about one's data by mail.                                                  |

## Decision

Option A.

1. The site says "a mail to us" wherever it says what reaches us only if someone sends it, so it covers both addresses. A sentence about `limit@relay.fidant.se` alone, such as its 30 days, still names it.
2. The privacy page says that Proton keeps mail to `privacy@fidant.se`, in which countries Proton says it stores it, that the mail usually isn't end-to-end encrypted and that there is no deletion rule yet. It asks people not to put a Fidant link, a file name or a secret in it.
3. `docs/invariant-exceptions.md` lists the mail under both invariants.

### Left to David

- Whether the mail stays with Proton or moves.
- When it is deleted. Until a rule exists, no text promises one.

David also confirms that the mailbox forwards nothing to another service: the repository can't show it.

### Replacements

| Where it says                                                                                                                                                                                        | Read                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Class C: "the plaintext bytes. Allowed nowhere outside the sender's and recipients' browsers."                                                                                                       | As 0043 and the later records that amend it read it, and also except anything a person writes in or attaches to a mail to `privacy@fidant.se`. It may appear only in that mail: at Proton, and on the device of whoever opens the mailbox. Never in a log of ours or anywhere else. What the person's own mail provider keeps is outside these lists. |
| Class K: "the fragment secret, the full key, every derived key (signaling key, file and chunk keys), and the receipt salt. Allowed nowhere."                                                         | The same, and also except the fragment secret of a link a person writes in a mail to `privacy@fidant.se`, only where the class C row allows that mail. Derived keys, the receipt salt and the ICE pwd stay allowed nowhere.                                                                                                                           |
| Class M: "Allowed nowhere, except the receipt exception for the file name."                                                                                                                          | The same, and also except a file name, type or exact size, or a recipient label, that a person writes in or attaches to a mail to `privacy@fidant.se`, only where the class C row allows that mail.                                                                                                                                                   |
| 0041: "Neither may appear anywhere else: never in the server, a relay, a log, the command's own status lines on stderr, the summary the menu leaves in the scrollback, or any other infrastructure." | As 0043 and the later records read it, and also except where the rows above allow that mail.                                                                                                                                                                                                                                                          |

## Consequences

- No test can check this exception: the mail passes none of our code, and the leak checks record only what our own pages, server, relay and CLI send.
- Whoever answers the mail can delete one that holds a link, a file or a secret at once. Proton's backups keep it for up to 30 days more, by its policy.
- If David moves the mail or sets a rule, the privacy page, "Where traces are kept" and `docs/invariant-exceptions.md` change with it.
