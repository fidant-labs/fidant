# 0226: Whether a request form can have a field the sender can skip

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-825
- Features: request, cli

## Context

- Every field on a request form is required, a choice that takes several picks included (0109, Decision; 0115 points 4 and 6). 0109 says of the rest: "A requester who wants something optional makes a second request."
- In the live run of the lunch order demo (`docs/lunch-order-demo.md`), with one choice field per menu section, a colleague who wanted no starter couldn't submit. The demo got around it with an extra option in each section: "No starter", "No main" and "No drink". That is the only case we know of. We have no reports from users.
- The example in `/request-template.txt`, which agents copy, had the same fault: "Extras", with several picks and the options Bread, Salad and Coffee, can't be answered by someone who wants none.
- The extra option works only for a choice. A text field takes "none" or "-", which its sender has to think of. A file field can't be skipped at all: its sender picks some other file, or doesn't submit.
- FORM is JSON in 2,048 encrypted bytes (0107, 0115). The answer is a bundle with exactly one item per field, in the form's order, and the requester's side checks it before RECEIPT (0109 points 2 to 4).

### What released code does with an optional field

We ran `decodeFields`, `readBundle`, `answersChoices`, `parseTemplate` and `formProblem` from `main` at a5fb0733 on hand-made forms and bundles, on 2026-12-28. `form.ts`, `bundle.ts` and `frames.ts` are the same there as in the commit that raised the CLI to 0.28.0, the lowest version the pages take (`MINIMUM_CLI`). A page opened since 10 December runs the same form code and makes the same checks on an answer.

| How FORM or the template marks the field                                            | What a sender's page or CLI from before does                                                                                                                                                                        |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An extra element in the field's tuple, such as `["text","Main",true]`               | "invalid form": the attempt ends as a dropped connection, and nothing says why.                                                                                                                                     |
| A new kind, such as `["optional-file","Receipt"]`                                   | `UnknownFieldKindError`: the page says to reload, the CLI to upgrade. Nothing of the form shows.                                                                                                                    |
| A new key beside `fields`, such as `"optional":[1,2]`, the skippable fields' places | Ignored: the form shows with every field required, as today. An answer to all of it still fits. `fidant submit` without a file for it says how many files, texts and picks the request asks for, and sends nothing. |
| `"optional":true` in a template link's field                                        | Ignored: the request page opens with the field required.                                                                                                                                                            |

| What stands in the answer for a skipped field            | What the requester's side from before does |
| -------------------------------------------------------- | ------------------------------------------ |
| An empty text for a text field                           | Takes it                                   |
| An empty text for a choice, several picks or one         | Refuses it: the reply doesn't match        |
| An empty text, or an empty file with no name, for a file | Refuses it: the reply doesn't match        |
| No item                                                  | Refuses it: the reply doesn't match        |

A requester's side from before never asks for an optional field, so it never gets such an answer from a sender that follows the form. So a key beside `fields` can be added with no change to `FRAME_VERSION` or `MINIMUM_CLI`, as `from` was (0145). The widest form of files and texts without a name, 1,960 bytes, would take 1,993 with every field marked, of the 2,046 there are. A form with long options, or with the requester's name, can already be too close to that limit for the key.

## Options considered

| Option                                                          | For                                                                                                                               | Against                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. The extra option, and tell agents to add one                 | Works today with every page and CLI. The answer says "No starter", so the requester knows that the field was read and not missed. | Only for a choice. Whoever writes the form must think of it. With several picks, someone can pick "No starter" and a starter.                                                                                                                                                                                                                                  |
| B. An optional mark on any field, sent as a key beside `fields` | Covers files and texts too. Needs no new floor.                                                                                   | A box per field in the builder, "optional" and a way to clear a picked radio button on the submit page, an empty answer that every list of answers must show as skipped, a way to skip a given field in `fidant submit` and to mark one in `fidant request`, and a key in the template format. An older sender still can't skip, and isn't told that it could. |
| C. Let a choice with several picks take none, with no mark      | The smallest change to the page. "Pick one or more" becomes "Pick any".                                                           | A requester's page from before refuses the empty answer after the sender pressed Submit. Requesters who need an answer lose the check. Nothing for one pick, texts or files.                                                                                                                                                                                   |
| D. A second request for what is optional, as 0109 says          | Nothing to build.                                                                                                                 | Two links to send and two answers to match by hand. For a group, nothing ties a person's two answers together.                                                                                                                                                                                                                                                 |

## Decision

Option A. Every field stays required, and a choice that someone may want to skip gets an option that says so.

1. **The habit.** Whoever writes a choice field adds an option such as "No starter" when someone may want none. The sender picks it like any other.
2. **Agents.** `/request-template.txt` tells agents to add one, and its example has "No extras" in "Extras".
3. **Nothing else changes:** not FORM, the bundle, the template format, the request and submit pages, or the CLI.
4. **What would change this.** Someone who needs a file that only some senders have, such as a power of attorney beside a signed contract. The extra option can't do that. Option B then gets an issue of its own, and starts from here:
   - `"optional":[<places>]` beside `fields` in FORM, with the form's size checked with it, since it can push a form that fits today over the limit, and `"optional":true` on a template's field;
   - an item for every field still, so the places keep matching, with an empty text for a skipped one of any kind, which a requester's side takes only for a field it marked;
   - the submit page, the request page, `fidant submit` and `fidant request` in the same pull request, or gaps in `apps/cli/src/parity.ts`;
   - no new `FRAME_VERSION` or `MINIMUM_CLI`. A sender's page or CLI from before asks for every field, as today.

We chose A over B because the one case we know of is a choice, which A covers in every release, and because "No starter" tells the requester more than an empty answer. B costs a control or an option in four places for a need that nobody has reported.

## Consequences

- A person who builds a form by hand isn't told of the habit. A sender who can't skip a choice has to ask the requester, whose form is fixed once it has a link.
- With several picks, "No starter" and a starter can be picked together. The requester sees both and has to ask.
- A form can't ask for a file that only some senders have. The requester makes a second request for it, as 0109 says, or asks for it in a text.
- The lunch order demo keeps its form.
