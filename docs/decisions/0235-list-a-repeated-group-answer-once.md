# 0235: List a group's answer once when its sender sends it again

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1031
- Features: request, cli, recovery

This record amends 0108 (`0108-group-requests.md`), 0124 (`0124-hold-a-delivered-group-pairing.md`) and 0128 (`0128-cli-group-request.md`): read the places of them that "Replacements" below lists with those replacements, from the merge of FID-1031's pull request. It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once the owner has agreed to it.

## Context

- A group link's page, and `fidant request --group`, list or save a submission once RECEIPT went out. RECEIPT can still be lost on its way, when the connection drops just then. The requester has the answer, and the sender doesn't know it.
- The sender then stays on the link, is paired again and sends everything again. Before this record that was a second submission: listed or saved twice, and counted twice towards the link's limit (0138, 0222).
- Seen on 2026-12-28 with the first RECEIPT dropped in a real browser. With `fidant submit` as sender the second one was listed about 30 s after the first, which is how long the server holds the link for the first pairing. With the submit page as sender it came within seconds. `fidant request --group` saved a second file.
- 0223 covers the other half: a RECEIPT that couldn't go out at all. A group's page doesn't list that submission, so its repeat is the first one listed.
- Who has which key:

| Sender          | Its key pair                                                                                                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The submit page | One for as long as the page is open, also after Remove and a new Submit. A reload, or the link opened again, makes a new one. After "delivered" the page offers neither Remove nor Submit, so it delivers at most once. |
| `fidant submit` | One for each run, which ends when its submission is delivered.                                                                                                                                                          |

So a sender that comes back with the same key is one that never heard "delivered".

## Options considered

What makes an answer the same as one the link has:

| Option                                                  | For                                                          | Against                                                                                                                                                                     |
| ------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. The sender's key                                     | Simple, and the key is proven.                               | Someone whose receipt was lost can press Remove, change the answer and submit it with the same key. The change would be dropped, and its sender told that it was delivered. |
| B. The content's checksum                               | Catches a new run or a reloaded page too.                    | Two people who answer "yes" are two answers. One of them would be missing.                                                                                                  |
| C. The key, the checksum and the sender's name (chosen) | Only a sender's own unchanged answer is a repeat of another. | A new page or run has a new key, so its answer counts again.                                                                                                                |

When the requester's side knows:

| Option                                                                                                         | For                                                                                            | Against                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| D. At META, from its name and size, or a checksum added to it                                                  | Nothing is sent twice.                                                                         | META is what the sender says it will send. A receipt for it would be for content that didn't arrive.                                 |
| E. Once all of it has arrived again and its checksum matches (chosen)                                          | It rests only on what arrived. No frame or message changes, so every released sender gains.    | The answer, at most 32 MiB of files, is sent once more.                                                                              |
| F. The requester's side tells the sender which checksums it has from its key, and the sender looks for its own | Nothing is sent twice, it rests on nothing the sender says, and it works on a closed link too. | A new sealed message, new states on both senders, and a rule for older ones. More than this bug needs. See "A link that has closed". |

## Decision

Options C and E.

1. **What is the same.** The sender's public key, the SHA-256 of the whole answer and the sender's name are all equal to those of the latest answer the link has listed or saved from that key. The answer's checksum covers its texts, picks, files and file names. Only the latest counts: a sender that is paired again sends what it sent last. Someone whose receipts are lost and who submits noon, then evening, then noon again has changed their mind twice, and the requester's newest entry has to say noon.
2. **What is trusted.** The key is proven: only its owner derives the secret that opened the connection. The checksum is the one the requester's side computed over what arrived, and it matched END's. The name is only what the sender says, so it can never make an answer a repeat by itself: another name makes it a new answer, so that a corrected name reaches the requester.
3. **What a repeat does.** It is received and checked like any answer, and its sender gets RECEIPT and says "delivered". It isn't listed or saved, and takes no place towards the link's limit. While it arrives it uses one of the 4 pairings and reserves memory, like any other.
4. **`fidant request --group`** writes the repeat to files of its own while it arrives, since only the end shows that it is one. It then removes them at once, without waiting for the socket's 5 s (0124). stdout gets no line. stderr says after the submission's number that the same submission came again and was saved already. For an answer that is shown, it says shown.
5. **The page** shows nothing new. The card's activity log has the lines of the second connection, with "Received" (0177).
6. **What is remembered.** For each sender's key, the checksum and the name of its latest listed answer: at most 231 characters each and at most 100 of them, so less than 50 KB. On the page it goes with the card. In the CLI it goes when the run ends. It is never written, logged or sent.
7. **Remove.** A listed answer has no Remove of its own, only the whole link has, and that ends the link. So there is no removed answer that could come back. If answers get one, a removed answer should stay in what point 6 remembers, or it would return by itself.
8. **One-person links don't change.** After 0223 the page is done once everything has arrived, and `fidant request` ends, with the file or without it. Neither takes a second answer.

### Sending the same answer twice on purpose

A new run of `fidant submit`, and a page that was reloaded or opened again, has a new key, so the same answer counts twice, as 0138 point 4 says. So does one that was changed and changed back.

One case can't be told apart: the receipt was lost, and the sender presses Remove on the submit page before it has sent everything again, and then submits exactly the same answer under the same name, with no other answer in between. It counts once. The page hadn't said that the first one was delivered, so a second try is the likelier meaning.

### A link that has closed

The answer whose receipt was lost can be the one that filled the link, or the link can be stopped before its sender comes back. A page that still answers late senders then sends its sender the closed marker (0227): the link has closed, and there is no confirmation that this submission arrived. That is true, and it doesn't say that the submission is missing. But the page has the answer, and its sender isn't told. When the page can't answer, because the tab is closed or the card isn't among the 2 newest closed ones (0227 point 6), or when `fidant request --group` is finishing or has ended, nobody tells the sender: it waits, and is told that the submission may have arrived.

Letting such a sender back in would mean a link that takes connections, gives out the requester's network addresses and receives up to 32 MiB after it said that it had closed, before it can know whose they are. Option F is the better way: the sealed answer on a closed link could name the checksums it has from that key, and the sender, which knows its own, would say "delivered". It needs a new message, both senders and a decision about versions, so it is an issue of its own, FID-1034.

### Replacements

| Record | Where it says                                                                                              | Read                                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 0108   | Point 2: "The page accepts each text submission at its offer, without a click, and lists it as plain text" | The same, but it doesn't list a repeat of an answer it has (0235 point 1).                                              |
| 0124   | Point 3: "The card drops the pairing and lists the submission at once, as today."                          | The same, but a repeat isn't listed. Its socket is held as after any delivery.                                          |
| 0128   | Point 2: "A receiver whose file is saved counts as ended at that moment, and its path is printed then."    | The same. One whose answer is a repeat counts as ended once its copy is removed, and no path is printed (0235 point 4). |

## Consequences

- A lost receipt no longer shows one answer as two, and no longer closes a link one answer early.
- Someone can send the same answer over and over without using up the link's places. They could already do that with submissions that fail their checks. Each still holds one of the 4 pairings under the time limits of 0125.
- A sender whose receipt was lost and that comes back with a new key, such as after a reload, is still listed twice. The requester sees two equal answers, and nothing proves that they are one.
- No message, frame, link or log line changes, so `MINIMUM_CLI` and `FRAME_VERSION` stay. Released senders gain from it, and `fidant request --group` gets it at the CLI's next release.
- No exception to the leak model is added or widened: the keys and checksums stay in the memory of the page or the CLI that has the answers themselves.
