# 0243: Ask before received files that aren't saved are lost

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1044
- Features: send, request

This record extends 0121 point 6 (`0121-take-one-person-answers-unasked.md`), the question before the tab closes, from the request page to the receive page of a send link (`/r/`). It also amends 0112 (`0112-several-request-links.md`): read the points that "Replacements" below lists with those replacements, from FID-1044's merge.

## Context

- A send link's several items go to memory, each file with its own Download button, where the browser has no folder picker, as in Firefox and Safari (0111 point 1). One file that comes with a secret goes to memory too, where the browser has no save dialog.
- Such a file exists only in the tab until its Download is pressed. The link is used, and the sender has been told that they can close their tab.
- The page said "Download complete" beside the buttons, and closed or reloaded without a question. The request page already asked (0121 point 6), but it said "Download complete" too.
- On the request page, "Request another file" drops every card, and Remove drops one, without a question (0112 points 3 and 5). A press on either lost a file that nobody had downloaded.
- Moving to another page of the site loses nothing: the receive page stays mounted, a bar leads back to it, and "Clear it" asks first (0171, 0184).

## Options considered

| Option                                                             | For                                                                                          | Against                                                                                                  |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| A. Ask before the tab closes, and say on the page what isn't saved | The rule the request page has. The words also reach someone whose browser shows no question. | One more sentence on the card.                                                                           |
| B. Start every download by itself                                  | Nothing to press.                                                                            | Browsers ask about or block several downloads at once, and the page can't tell which it blocked.         |
| C. Ask about a shown secret too                                    | Nothing that arrived is lost without a question.                                             | Someone who has read or copied the secret would be asked every time. The page can't tell that they have. |

## Decision

Option A.

1. **The question.** The receive page asks before the tab closes or reloads while it holds a file in memory that its user hasn't downloaded. As in 0121 point 6, the press on Download is the stop. It doesn't ask about a lone file, which the browser saves by itself, about files written through a save dialog or into a folder, or about a text. Nor does it ask about an answer that has arrived while a safety number that differed holds it: no number can release it any more (0245), so nothing of it can be saved.
2. **The words.** For as long as that holds, the card says how many files aren't saved yet, above the Download buttons, and the page's bar and notification say "Received but not saved yet" in place of "Download complete" and what to press. The bar turns green, and the tab's icon gets its check, only once every file is downloaded, as the bar already did for several request links. A button that was pressed says "Downloaded" and still works. Once all are pressed, the sentence's place says "Nothing left to download." A one-person request's card and bar, which are the same components, say the same. While a typed fingerprint or a safety number holds the answer, Download is off, so the card leaves the sentence out.
3. **Starting over and Remove.** While a card holds a file its user hasn't downloaded, a group's card included, the first press on Remove asks with the words and the button "Clear it" has for a request (0171 point 2): "What you requested is lost unless saved." and "Clear anyway". So does "Request another file", or "Make a new request", while any card holds one. As there, a double click and a held key count as one press. A press on anything else, or the keyboard moving on, takes the question back. With no such file, or only files in an answer that can't be released any more (point 1), both act at the first press, as before.
4. **A secret among several items** keeps the sentence it had: it isn't saved anywhere, so copy it. It stays after the files are downloaded.

### Replacements

| Record | Where it says                                                                                                                            | Read                                                                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0112   | Point 3: "Every card, waiting or done, has a Remove button, with no confirm, as on the send page."                                       | Every card, waiting or done, has a Remove button, which asks first only while the card holds a file its user hasn't downloaded (this record's point 3). |
| 0112   | Point 5: "Once every link is done, the page shows one button, "Request another file", that starts over with an empty form and no links." | The button asks first while a card holds a file its user hasn't downloaded (this record's point 3).                                                     |

## Consequences

- The question before the tab closes is the browser's own, in its own words, and a browser can leave it out, mostly on phones. There the sentence on the card is all that warns.
- The page can't tell whether the browser finished saving a file, so a download that is cancelled after the press counts as downloaded. The button still downloads it.
- The browser's "Save link as" on a Download button isn't a press, so the page keeps asking about a file saved that way.
- A lone file whose automatic download the browser blocks can still be lost without a question. The card asks "Didn't see it?" beside Save file.
- Remove and starting over still drop a text or a choice that arrived without a question, as before.
- A group request's card already says that its submissions are kept only in the tab, and its page already asks before the tab closes.
- Nothing new is sent, stored or logged.
