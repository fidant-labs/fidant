# 0250: Ask before a typed secret is lost

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1056, FID-1057
- Features: send, handoff, request

This record amends 0184 (`0184-several-transfers-per-tab.md`), which stays Accepted, and 0249 (`0249-second-handoff-address-in-the-same-tab.md`) in its consequence about `/send` and `/sv/skicka/fil`.

## Context

- The send page asks before its tab closes or reloads only while a link is unfinished. It has done so since the first send page, which had no secrets, and no record chose to leave anything out.
- `fidant browser` always prints the English address, `/send/file`. Opened in a tab at `/send` or at the Swedish `/sv/skicka/fil`, it loads the page again (0249). What was added there without a link was then gone without a question, as after a reload or a closed tab. A page can't stop a load that starts in the address bar in any way but the browser's own question.

## Options considered

- **Ask about everything added.** A picked file is still on the computer, and a file from the CLI too, so getting it back costs a click or one more run of the command. A question at every reload would teach people to press past it.
- **Ask about a typed secret (chosen).** It exists only in the tab, so a load loses it for good.
- **Print a Swedish address.** The CLI doesn't know the browser's language, and a reload would still lose the secret.

## Decision

The send page also asks before its tab closes, reloads or goes to an address that loads a page, while a secret box holds text and the page has no link. With links it asks as before: until all are delivered. An empty box, a file and a typed name never make it ask.

The submit page asks in the same way while a text field holds text that hasn't been delivered, before Submit too. It goes on after the submission stopped, was declined or lost its connection, and after the link closed or the form changed: the text is still on the page, where it can be copied. From Submit until the answer arrives, it asks whatever was filled in, as before. A file, a choice and a typed name alone never make it ask.

### What it amends

- 0184, Context, "the browser asks before a tab with an open transfer closes", and Consequences, "The browser asks first while one is open": also while the send page holds a typed secret and no link, or the submit page an undelivered text (0250).

## Consequences

- A language switch, a link inside the site and starting a new send load nothing, so they never ask.
- In Chromium the email address on `/privacy` makes it ask too, though the mail program opens and nothing is lost. An unfinished link already did that.
- A file without a link is still lost unasked on a load. When the CLI handed it over, that CLI stops, and the person runs it again.
- After "Leave", the CLI's address loads the page and the secret is gone. After "Stay", the token isn't used and the address still works in a new tab.
- The question is the browser's own, in its own words, and a browser can leave it out, mostly on phones (0243).
- When the submit page says to reload, as after a changed form, the browser asks first while a text is typed.
- The pages use only that a text exists. Nothing new is sent, stored or logged.
- Checks: in `apps/e2e/tests/cli-handoff.spec.ts`, "the CLI's address asks before it drops a typed secret, which nothing else on the page does", and the end of "several secrets go on one link, numbered on both pages" in `secret.spec.ts`. For the submit page, "a submit page asks before a typed text is lost, until it is delivered" in `request.spec.ts`.
