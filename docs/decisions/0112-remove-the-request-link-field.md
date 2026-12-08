# 0112: Remove the request link field

- Status: Proposed
- Date: 2026-12-08
- Linear: FID-777

## Context

- 0063 gave the send page an "Answer a request link" field in step 2 of Send a file and Share a secret, so the page could answer a request link as the CLI does. A valid request link adds a recipient card, "Request 1" and so on, that shows the key fingerprint in place of a link.
- 0105 gave the request link its own page, `/s/<link ID>`, the send page in a submit mode, and renamed the field "Submit to a request link". 0107 point 10 limits the field to a one-field form of the page's kind, and otherwise removes the card and says "This request asks for something else: open its link". 0111 point 5 keeps the field's answer a plain transfer, while every other send from the page is a bundle.
- People find the field confusing. The send page's job is to send to a person with a link the page makes, and a field that takes someone else's link sits in the middle of that.
- A request link already has two ways to be answered: its own page, `/s/`, which also fills a form of several fields, and `fidant submit <request link> <file>`.
- The field carries a bug, FID-752: a request link pasted right after Remove sometimes adds no card. `apps/e2e/tests/request.spec.ts` works around it.

## Options considered

| Option                                     | For                                                                                                                                       | Against                                                                                                  |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| a. Remove the field                        | The send page does one thing. `/s/` and `fidant submit` answer a request link. FID-752's code goes, and the send page sends only bundles. | Someone who pastes a request link into the send page must open it instead.                               |
| b. Keep the field, and a paste opens `/s/` | A pasted request link still leads somewhere.                                                                                              | A field whose only job is to open a link the browser opens anyway. It still sits in step 2 and confuses. |
| c. Move the field behind a disclosure      | Out of the way for most people.                                                                                                           | The code, its plain-transfer path and FID-752 stay.                                                      |
| d. Keep the field and fix FID-752          | No change for anyone who uses it.                                                                                                         | The confusion stays, and so does a second way to submit that does less than `/s/`.                       |
