# 0145: A request can carry the requester's name

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-885
- Features: request, cli

This record amends 0106 (`0106-cli-request.md`), 0107 (`0107-request-forms.md`), 0109 (`0109-request-bundles.md`) and 0120 (`0120-request-safety-number.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-885's merge. It changes nothing in what counts as a leak (see point 9).

## Context

- A sender can give a name. META's `from` carries it, up to 100 characters (`MAX_FROM_LENGTH`) with none that `hasForbiddenCharacters` refuses, and the recipient sees it marked as not verified. A request has no such name. Whoever opens a request link sees what is asked for, but not who asks. 0106 left a requester name to later and refuses `--from` with `fidant request`.
- The requester's FORM frame carries the form to the submitter on every attempt, encrypted, before the submitter sends anything about the answer (0107). Its JSON is `{"group": bool, "fields": [...]}`, with `"number": true` on a Safety-number link (0120), and its body is always 2048 bytes, of which the JSON may take 2046.
- `decodeFields` in `packages/transfer/src/form.ts` ignores a key it doesn't know. It already did in CLI 0.14.0, the oldest release that `MINIMUM_CLI` allows. 0120 added `number` that way.
- The request link is not secret. It sits in chats, the browser's history, CI variables and job logs (0107). Released CLIs and pages parse it strictly, so a new part in it breaks them (0120).
- 10 labels of 60 characters and a name of 100, with `number`, make 870 bytes of JSON in ASCII, 1570 in 2-byte characters such as `å`, and 2270 in 3-byte characters such as Chinese ones, which doesn't fit. Without the name the last is 1960 bytes.

## Options considered

| Option                          | For                                                                                                                                         | Against                                                                                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. A key in FORM's JSON, `from` | Encrypted, and already sent on every attempt. Released CLIs and pages ignore it and still submit. No new frame. FORM's size doesn't change. | The submitter sees the name only once the two sides have paired. A released CLI doesn't show it. A long name and long labels may not fit together.          |
| B. A part of the request link   | The submitter sees the name before anything connects, also when the requester's page is closed.                                             | Puts the name wherever the link goes: chats, the browser's history, job logs. Every released CLI and page refuses the new link.                             |
| C. A frame of its own           | Leaves all of FORM's room to the form.                                                                                                      | A released submitter expects no such frame, so `FRAME_VERSION` and `MINIMUM_CLI` rise and every older CLI must upgrade, for a line that nothing depends on. |

## Decision

Option A. The requester may give a name. FORM carries it, and the submitter sees it marked as not verified.

1. **In FORM.** With a name, the JSON has the key `from`, for example `{"group": false, "from": "Anna", "fields": [...]}`. Without one there is no such key, and FORM stays byte for byte as today. `decodeFields` reads a missing `from` as no name. One that isn't a string or breaks point 2's rules makes the form invalid.
2. **The rules.** They are those of META's `from`: at most 100 characters, and none that `hasForbiddenCharacters` refuses. The requester's side trims the name, and a blank one is no name.
3. **It belongs to the form.** The name is one optional field in step 1 of the request page, not a choice per link. Every link of the form carries it, one-person and group. It locks with the form at the first Add link. "Request another file" keeps it, because the same person is asking.
4. **The fit.** `formFits` takes the name too, and checks the longest FORM, one person's with `number` and the name. The page checks the name at the first Add link. When the name has a forbidden character, or doesn't fit with the fields, the page says why under the field, focuses it and makes no link.
5. **The submit page.** Once FORM has arrived, the page shows "Request from Anna · not verified" above the fields, in Swedish "Förfrågan från Anna · inte verifierat". Without a name it shows nothing more than today.
6. **`fidant submit`.** It prints `Request from Anna (not verified)` on stderr, once, before the labels, through `printable()`, and only when stderr is a terminal. The name is another person's text, as a label is, and a CI job's log keeps neither (0107 point 13). So whoever runs a CI job doesn't see the name.
7. **`fidant request --from <name>`.** It works with every other option of the command. A name that breaks point 2's rules, or doesn't fit with the labels, stops the CLI with exit 2 before any request is made. The CLI doesn't print the name on the requester's machine.
8. **Template links leave it out.** A template link can be shared with a team (0119), whose members each ask in their own name. `templateFragment` and `parseTemplate` don't change.
9. **The leak model.** No exception is added or widened. The name is not a file's content, name or metadata, nor a key, but it is held to a label's rule (0107 point 13): the memory of the two sides, encrypted FORM frames, the two people's own pages, and the submitter's terminal. It reaches no request link, template link, signaling message, server or relay. `--from` also puts it on the requester's own command line, so in the shell's history, in the process list, and in a CI job's definition or an agent's transcript. That is the trace a sender's `--from` already leaves (0046), which `docs/invariant-exceptions.md` doesn't list either. The e2e spec watches the name with `leaks.watchText`.
10. **Versions.** `apps/cli` gets its next minor version. `MINIMUM_CLI` stays 0.14.0 and `FRAME_VERSION` stays 6, because a released CLI ignores `from` and still submits.

### Replacements

| Record | Where it says                                                                                                                                                                                                    | Read                                                                                                                                                                              |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0106   | "Arguments", as 0126, 0132, 0134, 0136 and 0143 read it: `--from` is among the options that stop it with exit 2, since "the requester gives no name"                                                             | `--from <name>` is an option of `fidant request`. It stops with exit 2 only when the name can't be sent (0145 point 7).                                                           |
| 0106   | "Consequences", known gaps: "Labelled fields and a requester name are FID-744 and FID-745."                                                                                                                      | FID-885 adds the requester's name.                                                                                                                                                |
| 0107   | Point 3, as 0115 and 0120 read it: FORM's JSON                                                                                                                                                                   | With a name, it also has `"from": "<name>"` (0145 point 1).                                                                                                                       |
| 0107   | Point 12, as 0129 and 0130 read it: when stderr is a terminal, `fidant submit` prints every field's label                                                                                                        | It prints the requester's name first, if FORM has one (0145 point 6).                                                                                                             |
| 0107   | Point 13: where a label may be, as 0134 reads it: "on the CLI's stderr only when that is a terminal", and never in "signaling, the server, a relay, a log or the request link"                                   | The same holds for the requester's name, which may also be on the command line of `fidant request` (0145 point 9). 0134's exception for a label's output doesn't cover it.        |
| 0107   | "Consequences": "Whoever pairs with the requester's page first reads the form's labels", and its replacement of 0106's point 8: every sender that pairs before the CLI accepts a file learns "the form's labels" | They also read the requester's name, if there is one.                                                                                                                             |
| 0109   | Point 1, as 0115 reads it: the worst form of file and text fields fits `FORM_PADDED_BYTES`                                                                                                                       | It fits without a name. With one, a form of any fields fits only if `formFits` says so (0145 point 4).                                                                            |
| 0120   | Point 3: "`formFits` checks the longest FORM a form can make, the one-person FORM with `number`. The worst form of file and text fields is then 1960 bytes of JSON, within 2048."                                | The longest FORM is the one-person FORM with `number` and the name. 1960 bytes is the worst without a name. With one it can be too long, and then no link is made (0145 point 4). |

## Consequences

- Known limit: the requester writes the name, and nothing checks it. Anyone can make a request link that claims to be from someone else. So the name is always marked as not verified, on the submit page and in the CLI, and it proves nothing about who gets the answer. Someone who swaps a request link on its way can put the real requester's name in their own form. What catches that is the submitter's check of the safety number (0127), not the name.
- Everyone who opens the link while the requester's side answers reads the name, as they read the labels: a stranger with the link, anyone in a group, and a hostile signaling server that swaps the sender's key (0107). The hint under the field says that whoever opens the link sees it. A requester who doesn't want that leaves it empty.
- The submitter learns the name only once the two sides have paired, as with the form itself.
- FORM is always 2048 bytes, so its size shows the network and a relay neither the name nor whether there is one.
- A released `fidant submit`, and a page loaded before this change, submit as before and show no name.
- The page and the CLI can refuse a long name with a long form, mostly in 3-byte characters or with many options. The requester shortens the name, a label or an option.
- FID-885's pull request updates `docs/how-fidant-works.md`, the `technical` text, the `/how/traces` explorer's text, `/how/cli` and `docs/features.md`.
