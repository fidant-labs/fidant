# 0113: Remove the request link field

- Status: Accepted
- Date: 2026-12-08
- Linear: FID-777
- Features: send, request

This record amends 0063 (`0063-send-from-ci.md`), 0105 (`0105-request-and-submit.md`), 0107 (`0107-request-forms.md`) and 0111 (`0111-every-send-a-bundle.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-777's merge. It changes nothing in what counts as a leak (see "Consequences").

## Context

- 0063 gave the send page an "Answer a request link" field in step 2 of Send a file and Share a secret, so the page could answer a request link as the CLI does. A valid request link adds a recipient card, "Request 1" and so on, that shows the key fingerprint in place of a link.
- 0105 gave the request link its own page, `/s/<link ID>`, the send page in a submit mode, and renamed the field "Submit to a request link". 0107 point 10 limits the field to a one-field form of the page's kind, and otherwise removes the card and says "This request asks for something else: open its link". 0111 point 5 keeps the field's answer a plain transfer, while every other send from the page is a bundle.
- People find the field confusing. The send page's job is to send to a person with a link the page makes, and a field that takes someone else's link sits in the middle of that.
- A request link already has two ways to be answered: its own page, `/s/`, which also fills a form of several fields, and `fidant submit <request link> <file>`.
- The field carries a bug, FID-752: a request link pasted right after Remove sometimes adds no card. `apps/e2e/tests/request.spec.ts` works around it.

## Options considered

| Option                                     | For                                                                                                                                                           | Against                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| a. Remove the field                        | The send page does one thing. `/s/` and `fidant submit` answer a request link. FID-752's code goes, and outside submit mode the send page sends only bundles. | Someone who pastes a request link into the send page must open it instead.                               |
| b. Keep the field, and a paste opens `/s/` | A pasted request link still leads somewhere.                                                                                                                  | A field whose only job is to open a link the browser opens anyway. It still sits in step 2 and confuses. |
| c. Move the field behind a disclosure      | Out of the way for most people.                                                                                                                               | The code, its plain-transfer path and FID-752 stay.                                                      |
| d. Keep the field and fix FID-752          | No change for anyone who uses it.                                                                                                                             | The confusion stays, and so does a second way to submit that does less than `/s/`.                       |

## Decision

Option a. The send page loses its "Submit to a request link" field. A request link is answered on its own page, `/s/<link ID>`, or with `fidant submit <request link> <file>`. Nothing on the wire changes: no signaling message, frame, link format or handoff.

### Replacements

| Record | Where it says                                                                                                                                                        | Read                                                                                         |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 0063   | "What FID-645 built", "The send page": step 2 has an "Answer a request link" field that adds a "Request 1" recipient, "So the send page and the command stay on par" | The send page has no such field. A browser answers a request link on its page, `/s/` (0105). |
| 0105   | "The words": "Submit to a request link" ("Skicka in till en förfrågningslänk") on the send page's field                                                              | No such field or words.                                                                      |
| 0105   | "Consequences": the page's keys "stay in page memory, as they do on the send page's field"                                                                           | They stay in page memory.                                                                    |
| 0107   | Point 10, "The send page's field"                                                                                                                                    | Void: the field is gone.                                                                     |
| 0111   | Point 5: "The submit page, `fidant submit` and a request link pasted into the send page answer a one-field form with a plain transfer"                               | The submit page and `fidant submit` answer a one-field form with a plain transfer.           |

## Consequences

- Outside submit mode, the send page sends only bundles, to recipient links. The "Request N" card, its fingerprint view and its plain transfer go. Plain answers to a request come only from `/s/` and `fidant submit`.
- FID-752 no longer applies: the code it is about goes. The workaround in `apps/e2e/tests/request.spec.ts` and the field's specs go with it.
- `fidant submit` is unchanged, so `apps/cli` keeps its version and `MINIMUM_CLI` stays. `ALL_CAPABILITIES` has no request capability, so parity holds and `apps/cli/src/parity.ts` gains no gap.
- The leak model doesn't change. A request link is pasted in one place fewer, and no exception is added or widened.
- Someone who pastes a request link into the send page gets nothing from it and must open the link instead.
- FID-777's pull request removes the field from `docs/how-fidant-works.md` and from the web text and `apps/e2e/README.md` that name it.
