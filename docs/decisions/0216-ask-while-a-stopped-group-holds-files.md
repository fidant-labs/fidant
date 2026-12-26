# 0216: Ask before closing while a stopped group holds unsaved files

- Status: Proposed
- Date: 2026-12-27
- Linear: FID-1021
- Features: request

This record amends 0108 (`0108-group-requests.md`) and 0112 (`0112-several-request-links.md`), which stay Accepted. Read them with the rows under "Replacements". It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once the owner has agreed to it.

## Context

- A group link's page asks before the tab closes or reloads only while it collects (0108 point 3). When that was decided, a group took only texts, which the page shows.
- Since 0116 a group link takes files too. They stay in the tab's memory until its user presses Download.
- So once a group link has stopped collecting, closing the tab loses the files that aren't saved, without a question. Their senders have already heard "delivered".
- A one-person link that is done does ask until its files are downloaded (0121 point 6).

## Options considered

| Option                                                   | For                                                             | Against                                                                             |
| -------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| A. Leave it: the page asks only while it collects        | No change.                                                      | Files that exist nowhere else on the requester's side go without a question.        |
| B. Ask until every file of a stopped group is downloaded | The same rule as for a one-person link. Nothing is lost unseen. | A requester who doesn't want a file has to remove the card, or answer the question. |

## Decision

Option B. While a group link that collects no more holds a file whose Download hasn't been pressed, the page asks before the tab closes or reloads. That covers a link its user stopped and one that is full. It stops asking once each file's Download has been pressed, the card is removed or a new request is made. The page can't tell whether the browser has finished saving, so the press is the stop, as in 0121 point 6. A text doesn't keep the page asking.

### Replacements

| Record | Where it says                                                                                                       | Read                                                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 0108   | Point 3: "While it collects, it asks before the tab closes or reloads"                                              | Also once it has stopped, while it holds a file its user hasn't downloaded (0216).       |
| 0108   | "Replacements", on 0084 point 1: "A group request's page asks while it collects (0108 point 3)"                     | Also once it has stopped, while it holds a file its user hasn't downloaded (0216).       |
| 0112   | Point 6, as 0121 amends it: "The page asks before the tab closes or reloads while any link still waits or collects" | Also while a group link that has stopped holds a file its user hasn't downloaded (0216). |

## Consequences

- The browser words the question, and shows it only if its user has clicked or typed on the page. A browser that drops a tab in the background doesn't ask.
- Nothing is stored or sent, so the leak model doesn't change.
- `fidant request --group` saves each file as it arrives, so it doesn't change.
