# 0137: The submit page is a page of its own

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-839
- Features: request

This record amends 0105 (`0105-request-and-submit.md`), 0107 (`0107-request-forms.md`) and 0120 (`0120-request-safety-number.md`). It changes nothing in what counts as a leak.

## Context

- 0105 made `/s/<link ID>` the send page in a submit mode, so the parity rule held with no change. Since then the two pages have grown apart: the submit page has a form from the requester (0107, 0109, 0115), groups (0108), a safety number it only shows (0120) and a stopped state (0125), and the send page has several items (0110), emailed links and chat posts. `SendPage.tsx` asked which page it was on about 50 lines.
- The submit page drew the name field, Submit and all of step 2 before the requester's form had arrived. The form then pushed them down, and the title changed from "Submit to a request" to "Submit a file". To the person who opened the link, the page flickered.
- Step 2, "Your submission", showed before anything was submitted, with a card titled "Request". A maintainer who opened a request link took it for the requester's page.
- The page can't wait in silence: without a direct connection it asks to allow our relay (0036), and the form can't arrive until that is answered.
- On a Safety-number link the requester's page asks about the number as soon as the two are connected (0120 point 5), which is before Submit.

## Options considered

| Option                                                                           | For                                                                                     | Against                                                                                        |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| A. Keep the submit mode and hide what comes too early                            | The smallest change                                                                     | More conditions in a page that already has about 50, and the card's texts stay the send page's |
| B. A page of its own on the shared sender controller                             | Each page says and shows only its own. The send page's script no longer holds the form. | Some wiring of the controller and the trace log is in both pages                               |
| C. A page of its own, and a shared hook for the wiring of the controller as well | No wiring twice                                                                         | The hook saves about 60 lines, and takes each page's own checks and answers as arguments       |

## Decision

Option B.

1. **The page.** `/s/<link ID>` is `apps/web/src/submit/SubmitPage.tsx`, with its own script. It shares the sender controller with the send page and the CLI, with `ALL_CAPABILITIES`, and does no reducer action and sends no signaling message itself. `apps/cli/src/parity.test.ts` checks that for both pages. How a request is hosted, filled in and sent is as before.
2. **One thing at a time.** Until FORM arrives, step 1 shows its title, its intro, that it waits for the requester's page, and a grey box where the form will be. The fields, the name and Submit come together. Step 2, with the submission's card, comes with Submit and goes with Remove.
3. **The same title throughout.** "Submit to a request", whatever the form asks for, and an intro that names neither a file nor a secret.
4. **What can't wait for Submit shows in step 1.** The relay question with its button, and a connection that failed. The safety number shows under Submit from when FORM arrives, and moves to the card with Submit.
5. **The card is the submission's.** It has no title of its own under "Your submission". Its steps are Waiting, Connected, Sending and Done, its sentences name the requester's page instead of a link, and the fingerprint is "Your key fingerprint".

### Replacements

| Record | Where it says                                                                                                | Read                                                                               |
| ------ | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| 0105   | "`/s/<link ID>` is the send page in a submit mode (`SendPage.tsx` with `request`), not a new page"           | It is a page of its own, `SubmitPage.tsx`, on the same sender controller (point 1) |
| 0105   | "The words": "Submit a file" or "Submit a secret" on its page                                                | "Submit to a request" on its page (point 3). The tab's title stays "Submit a file" |
| 0105   | "step 2 is the request's card with its key fingerprint"                                                      | Step 2 is the submission's card, and shows from Submit (points 2 and 5)            |
| 0107   | Point 9: "Until FORM arrives, step 1 says it waits for the requester's page, with the key fingerprint shown" | Step 1 says it waits. The fingerprint shows on the card, from Submit (point 2)     |
| 0120   | Point 4: the submit page shows the number "on its card beside the key fingerprint"                           | Under Submit before it is pressed, and on the card after (point 4)                 |

## Consequences

- Nothing a person can use moves when the form arrives. A long form is still taller than the grey box.
- The page is still blank until its script has run: its HTML holds no prerendered text, as on `/r/`.
- The requester can't be given the fingerprint before Submit. Nothing has been sent to them then that it would check.
- A new script name, `SubmitPage`, tells the CDN that a request link's page opened. The address already did.
- FID-819's "Verification" toggle (0127) goes on `SubmitPage.tsx`.
- A change to how the pages wire the controller, such as a new sender event, may need an edit in both.
