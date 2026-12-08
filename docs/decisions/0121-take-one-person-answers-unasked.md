# 0121: Take a one-person answer without a click

- Status: Proposed
- Date: 2026-12-08
- Linear: FID-804

## Context

- A one-person request is the request of 0084, 0105 and 0107: one link, one sender, with the pin and the optional fingerprint as its checks (0108 point 1). Its page answers the first sender without a click (0084 point 2) and sends it FORM. The offer then shows the sender's name, marked as not verified, the total size, the form's labels, Receive and Decline (0114 point 4).
- Receive is the page's first ACCEPT, and it pins the sender's key (0107 point 11, as 0108 and 0114 amend it). A one-field form's bundle streams, as a send does: a file to the save picker where the browser has one, or to memory, and a text to memory (0114 point 4). A form of several fields goes to memory (`BlobSink`), and `readBundle` checks it before RECEIPT (0109 points 4 and 6). A bundle the page refuses clears the pin (0109 point 7).
- While the fingerprint field holds a print that is "no match" or "incomplete", or the page is still working out the sender's fingerprint, Receive stays off (`holdsFile`, 0084 point 6 as 0107 amends it). An empty field holds nothing back.
- A group link takes each submission at its offer, without a click, into memory, when its size is at most `maxGroupBundleBytes(fields)`: `maxTextBundleBytes(fields.length)`, plus `MAX_GROUP_FILES_BYTES` (32 MiB) when the form has a file field (0116 point 2, `takesGroupOffer`). Its card lists each file with a Download button (`SaveLink`, which doesn't click itself) and shows each text on screen. Nothing reaches the disk until its user presses Download (0116 point 3).
- So on a one-person link the sender waits, paired and idle, until the requester comes back to the tab and presses Receive. A CI job that answers sits billed meanwhile, which is why 0084 point 2 chose no Accept gate before the page answers. A group link, which trusts its senders less, takes the same sizes without a click.
- The save picker (`showSaveFilePicker`) opens only on a click. On a browser without one, the done view of a lone file in memory saves it with a link that clicks itself, so a download starts unasked.
- `fidant request` already accepts the first bundle offered at once, pins that sender's key then and streams the file into the folder named on its command line, with no cap (0106, as 0107 and 0114 amend it; FID-754).
- The request page asks before the tab closes or reloads while any link still waits or collects (0112 point 6). A done one-person card doesn't keep it asking: until now its user had pressed Receive and saved the file, or held it on screen.
- Each card caps only its own memory. A budget for the whole tab, shared by its cards, is FID-796, still open.

## Options considered

For each option: what the requester must do, where the answer goes, and what it costs in memory.

### A. Take an answer under a cap at its offer, into memory

At the offer, a one-person card takes an answer of at most a fixed size without a click, into memory, and pins the sender then. It lists each file with a Download button and shows each text, as a group card does. Nothing reaches the disk until its user presses Download. A larger answer keeps Receive and Decline.

| For                                                                                                                                                                | Against                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The sender doesn't wait for the requester. No server, frame or signaling change, and the group card's code and caps serve. Large files still stream after a click. | The first sender to answer is pinned without the requester's say, a stranger included, and can fill the card's memory up to the cap and use up the link. A file held in memory is lost if the tab closes before Download. |

### B. Take every answer into memory, without a click

As A, with no cap.

| For                                         | Against                                                                                                                                 |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| No click for any answer, whatever its size. | A large file fills the tab's memory, where it streams to disk today (0114, "A one-field form"). Anyone with the link can crash the tab. |

### C. Keep the click

Nothing changes.

| For                                                                  | Against                                                                                                        |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Nothing to build. The requester sees every offer before it is taken. | The sender waits for the requester, and a one-person link asks for more than a group link for the same answer. |

### D. Stream every answer to disk, without a click

The page saves each answer as it arrives.

| For              | Against                                                                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No memory limit. | Not possible on the page: the save picker opens only on a click. A download without a picker would save whatever the first sender sends into the Downloads folder, unasked. |

### The cap

| Option                                                 | For                                                                                                           | Against                                                                           |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `maxGroupBundleBytes(fields)`, as one group submission | One rule for both kinds of link, already built and tested (`takesGroupOffer`). It covers several-field forms. | 32 MiB of files is less than many signed documents with scans.                    |
| A larger cap for one person                            | Fewer answers need Receive.                                                                                   | More memory per card, and eight cards waiting at once (0112 point 4) multiply it. |
| A budget shared by the tab's cards                     | Bounds the tab, not just each card.                                                                           | It is FID-796, for group cards too, and it doesn't need to block this.            |

### A typed fingerprint

| Option                                               | For                                                                                           | Against                                                                                                 |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Hold the offer until the print matches, then take it | A requester who typed a print takes only from the sender it names. A typo can still be fixed. | A sender with another key waits at the offer, paired, until the requester declines or clears the field. |
| Decline an offer whose print doesn't match           | The wrong sender is let go at once.                                                           | A typo, or a print still being typed, declines the right sender.                                        |
| Ignore the print for the take                        | Simplest.                                                                                     | A requester who typed a print to choose the sender gets any sender's answer.                            |

### After the take

| Option                                                                   | For                                                                         | Against                                                                                            |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| The page asks before the tab closes until every taken file is downloaded | A file the requester never chose to take isn't lost to a closed tab unseen. | A requester who doesn't want a file must remove its card to stop the question.                     |
| As today: a done card doesn't ask                                        | Nothing to build.                                                           | A file taken without a click can be lost when the tab closes, before its user knew it had arrived. |
