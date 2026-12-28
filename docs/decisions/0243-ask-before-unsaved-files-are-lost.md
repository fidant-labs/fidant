# 0243: Ask before received files that aren't saved are lost

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1044
- Features: send, request

This record extends 0121 point 6 (`0121-take-one-person-answers-unasked.md`), the question before the tab closes, from the request page to the receive page of a send link (`/r/`). 0121 keeps every rule it has.

## Context

- A send link's several items go to memory, each file with its own Download button, where the browser has no folder picker, as in Firefox and Safari (0111 point 1). One file that comes with a secret goes to memory too, where the browser has no save dialog.
- Such a file exists only in the tab until its Download is pressed. The link is used, and the sender has been told that they can close their tab.
- The page said "Download complete" beside the buttons, and closed or reloaded without a question. The request page already asked (0121 point 6), but it said "Download complete" too.
- Moving to another page of the site loses nothing: the receive page stays mounted, a bar leads back to it, and "Clear it" asks first (0171, 0184).

## Options considered

| Option                                                             | For                                                                                          | Against                                                                                                  |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| A. Ask before the tab closes, and say on the page what isn't saved | The rule the request page has. The words also reach someone whose browser shows no question. | One more sentence on the card.                                                                           |
| B. Start every download by itself                                  | Nothing to press.                                                                            | Browsers ask about or block several downloads at once, and the page can't tell which it blocked.         |
| C. Ask about a shown secret too                                    | Nothing that arrived is lost without a question.                                             | Someone who has read or copied the secret would be asked every time. The page can't tell that they have. |

## Decision

Option A.

1. **The question.** The receive page asks before the tab closes or reloads while it holds a file in memory that its user hasn't downloaded. As in 0121 point 6, the press on Download is the stop. It doesn't ask about a lone file, which the browser saves by itself, about files written through a save dialog or into a folder, or about a text.
2. **The words.** For as long as that holds, the card says how many files aren't saved yet, above the Download buttons, and the page's bar and notification say "Received, not saved yet" in place of "Download complete". The bar turns green only once every file is downloaded, as it already did for several request links. A one-person request's card and bar, which are the same components, say the same.
3. **A secret among several items** keeps the sentence it had: it isn't saved anywhere, so copy it. It stays after the files are downloaded.

## Consequences

- The question is the browser's own, in its own words, and a browser can leave it out, mostly on phones. There the sentence on the card is all that warns.
- The page can't tell whether the browser finished saving a file, so a download that is cancelled after the press counts as saved. The Download button stays.
- A group request's card doesn't change: it already says that its submissions are kept only in the tab, and its page already asks.
- Nothing new is sent, stored or logged.
