# 0121: Take a one-person answer without a click

- Status: Accepted
- Date: 2026-12-08
- Linear: FID-804

This record amends 0084 (`0084-request-page.md`), 0107 (`0107-request-forms.md`), 0108 (`0108-group-requests.md`), 0109 (`0109-request-bundles.md`), 0112 (`0112-several-request-links.md`) and 0114 (`0114-every-transfer-a-bundle.md`): read the points of them that "Replacements" below lists with those replacements, from FID-804's merge. Every replacement is about one-person links only, so a group link keeps every rule it has. It changes nothing in what counts as a leak (see point 8).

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
## Decision

Option A, with the group's cap. A one-person card takes an answer of at most `maxGroupBundleBytes(fields)` at its offer, without a click, into memory, and pins its sender then. A typed fingerprint holds the take until it matches. Nothing reaches the disk until its user presses Download, and the page asks before the tab closes until every taken file is downloaded. A larger answer keeps Receive.

1. **Taken at the offer, under the cap.** A one-person card takes an answer at its offer, without a click, when its size is at most `maxGroupBundleBytes(fields)`, the cap of one group submission (0116 point 2), and no typed fingerprint holds it (point 3). `takesGroupOffer` becomes `takesOffer`, one check for both kinds of link. The rule holds for a form of one field and of several. The answer goes to memory, and the save picker never opens. The checks stay as they are: the lone item's kind at the manifest (0114 point 4, as 0115 amends it), `readBundle` and `answersChoices` before RECEIPT. A refused answer gets no RECEIPT and clears the pin (0109 point 7).
2. **The pin at the take.** The take is the page's first ACCEPT, so it pins the sender's key then, without the requester's say. From the pin, 0084 point 5's rule holds: the same key is accepted, another is refused as "Another sender connected to this request", and "Wait for a new sender" clears the pin.
3. **A typed fingerprint.** While the field holds a print that is "no match" or "incomplete", or the page is still working out the sender's fingerprint, the page takes nothing: the offer shows Receive, off, and Decline. Once the print matches, the page takes an answer under the cap without a click. It never declines on its own. An empty field holds nothing back.
4. **Saved only on a click.** The done card lists each file with its name, its size and a Download button (`SaveLink`, which doesn't click itself), and shows each text on screen with Copy, as a group card does. For a form of one field the card's label names the field; a form of several lists each item under its own field's label. Nothing is written to disk until its user presses Download.
5. **Over the cap.** A larger answer shows Receive and Decline, as 0114 point 4 says. Receive pins the sender and streams a file to the save picker or to memory.
6. **The page asks before the tab closes.** A done one-person card that holds a taken file its user hasn't downloaded keeps the page asking before the tab closes or reloads, as a waiting link does (0112 point 6). It covers any file the done card holds in memory. It stops asking once every such file's Download button has been clicked, or the card is removed. The page can't tell whether the browser has finished saving the file, so the click is the stop. A text, shown on screen, doesn't keep it asking.
7. **The CLI.** No change. `fidant request` already accepts the first bundle at once, pins at that accept and streams the file into the folder its user named, which is its consent, with no cap (0106, FID-754). No sender changes, so `apps/cli/src/parity.ts` doesn't change.
8. **The leak model.** No exception is added or widened. The answer travels as before, inside the encrypted CHUNKs of its bundle, and stays in the tab's memory until Download. The page sends nothing new to the server or a relay, and the server's log lines don't change.

### Replacements

From FID-804's merge, read these points with these replacements.

| Record | Where it says                                                                                                                                   | Read                                                                                                                                                                                                                                                                    |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0084   | Point 2, as 0108 and 0116 amend it: "Download, or Show for a shared secret, still needs one", "The same for a one-to-one request"               | A one-person request takes an answer of at most `maxGroupBundleBytes(fields)` at its offer without a click, unless a typed fingerprint holds it, and a larger one waits for Receive. Its files reach the disk only when its user presses Download (0121 points 1 to 5). |
| 0084   | Point 6, as 0107 amends it: "While the result is \"no match\" or \"incomplete\", Download and Show stay off (`holdsFile`)"                      | While the result is "no match" or "incomplete", or the fingerprint is still being worked out, Receive stays off and the page takes nothing. Once it matches, an answer under the cap is taken without a click (0121 point 3).                                           |
| 0084   | Known gaps, as 0107 amends it: a stranger who hosts first "gets pinned only if the requester accepts what it sends"                             | Also when its answer is at most `maxGroupBundleBytes(fields)` and no typed fingerprint holds it: the page then takes it and pins the stranger without a click (0121 points 1 and 2).                                                                                    |
| 0107   | Point 11, as 0108 and 0114 amend it: the page pins the sender's key "at its first ACCEPT, when its user presses Receive"                        | At its first ACCEPT: the page's own, at the offer, for an answer under the cap, or Receive for a larger one (0121 points 1, 2 and 5).                                                                                                                                   |
| 0107   | "Consequences": a swapped key gives the new sender "a chance to offer its own file or text, which the requester still sees and chooses to take" | Under the cap the page takes it without a click, unless a typed fingerprint holds it (0121 points 1 and 3).                                                                                                                                                             |
| 0108   | "Replacements", on 0084 point 2 and on 0107 point 11: "The same for a one-to-one request"                                                       | A one-to-one request takes an answer under the cap at its offer without a click, and pins its sender then (0121 points 1 and 2).                                                                                                                                        |
| 0109   | Point 6: "Receive takes the bundle into memory (`BlobSink`), with or without a save picker"                                                     | On a one-person request, the page takes a bundle of at most `maxGroupBundleBytes(fields)` into memory at its offer, without Receive. Receive takes a larger one (0121 points 1 and 5).                                                                                  |
| 0109   | Point 7: "it clears the pin that its Receive set"                                                                                               | The pin that its Receive or its take set (0121 point 1).                                                                                                                                                                                                                |
| 0109   | "Consequences": "The requester sees each offer and chooses whether to take it, as before its first ACCEPT"                                      | Under the cap the page takes it without a click, unless a typed fingerprint holds it (0121 points 1 and 3).                                                                                                                                                             |
| 0112   | Point 6: "The page asks before the tab closes or reloads while any link still waits or collects"                                                | Also while a done one-person card holds a taken file its user hasn't downloaded (0121 point 6).                                                                                                                                                                         |
| 0114   | Point 4: the offer shows "Receive and Decline. Receive pins the sender", and "a file to the save picker or to memory"                           | For an answer of at most `maxGroupBundleBytes(fields)`, the page takes it at the offer without Receive, pins the sender then, and the item goes to memory, never to the save picker. A larger answer is as written (0121 points 1 to 5).                                |

## Consequences

- A sender, a CI job included, no longer waits for the requester to come back to the tab, for answers up to 32 MiB of files plus the text allowance.
- The first sender to answer under the cap is pinned without the requester's say. A stranger who reads the link and connects first can fill the card's memory up to the cap and use up the link. The way out is a new link. A requester for whom it matters who sends pastes the fingerprint first.
- The requester can decline only an answer the page holds: one over the cap, or one a typed fingerprint holds. Under the cap, the answer is taken before they see it, and a file they don't want sits in memory until they remove its card or close the tab.
- Each card holds at most one answer under the cap, so eight waiting one-person cards (0112 point 4) can hold about 8 × 32 MiB of files. A budget for the whole tab is FID-796.
- A requester who leaves a done card with an unsaved file gets asked before the tab closes, until they download every file or remove the card.
- FID-780 (a safety number on request links, record 0120, in progress) gates Download and Show on its check, not the take into memory: the page may take an answer before the safety number is compared, and holds it there until the check passes.
- FID-804's pull request updates the request specs, `docs/how-fidant-works.md`, `docs/features.md`, the `technical` text and the /how, /privacy and /security text that said a one-person answer needs Receive.
