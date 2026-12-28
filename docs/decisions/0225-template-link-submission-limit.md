# 0225: A template link can carry a group's limit

- Status: Accepted
- Date: 2026-12-28
- Linear: FID-844
- Features: request

This record amends 0119 (`0119-request-form-templates.md`), 0123 (`0123-template-link-group-mode.md`) and 0138 (`0138-group-link-submission-limit.md`): read the places of them that "Replacements" below lists with those replacements. It changes nothing in what counts as a leak (see point 6).

## Context

- Step 2 of the request page has a "Stop after" field for a group link, from 1 to 100 submissions, which starts at 100 (0138). A template link can start step 2 on A group (0123), but not set that number.
- So an AI agent that sets up "lunch for 8" must also tell its user to type 8, and a team that keeps a template types its number each time.
- An open page reads `v` 1 and ignores a key it doesn't know (0119 point 3). We ran the parser from `main` at a5fb0733 on a link with the new key: it read the fields and the group, and dropped the number.

## Options considered

| Option                                   | For                                                                                            | Against                                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Leave it out                             | Nothing to build.                                                                              | Whoever writes the template must also say which number to type.                                |
| **An optional `max` in `v` 1 (chosen)**  | Links already made keep working. A page from before this still reads the fields and the group. | Such a page shows 100 without saying that the link had another number.                         |
| `v` 2 with `max`                         | A page that can't read `max` says so.                                                          | Such a page refuses the whole link, fields included, over a number its user sees and can type. |
| `group` as a number, such as `"group":8` | One key, and no number without a group.                                                        | A page from before this refuses the link, because `group` must be a boolean (0123 point 3).    |

For a bad number, the page could also start at 100 and keep the rest. Its user would then see a normal page, make a link that takes 100 and not know that the template asked for something else.

## Decision

An optional `max` in `v` 1, beside `"group":true`. It sets only what "Stop after" starts at.

1. **The key.** `{"v":1,"group":true,"max":8,"fields":[...]}` starts step 2 on A group with "Stop after" at 8. Without the key it starts at 100, as before.
2. **A starting value, not a lock.** The requester can change it for each link before Add link, as 0138 says.
3. **Checking it.** `max` is a whole number from 1 to 100. Anything else, such as 0, 101, 1.5, `"8"` or `null`, makes the whole link invalid, as a wrong `group` does (0119 point 7). So does a `max` without `"group":true`: its page would start on One person, whose link takes a single answer, when its writer meant several.
4. **Copying it.** Copy template link writes `max` when step 2's pick is A group and its number is from 1 to 99. At 100, or while the field holds something that isn't such a number, it writes no `max`, so the link is the same as before this record. A template that someone writes is refused for a bad number instead (point 3), because the person who opens it can't know what was meant; here the number stays in the user's own step 2, where Add link refuses it.
5. **Starting over.** A new request on the page starts from the template's number, not from the last link's.
6. **The leak model.** No exception is added or widened. The number says only how many submissions a link takes, which is none of 0001's classes, and it sits in the fragment, which a browser never sends (0119 point 13). It stays out of the request link, FORM and every signaling message (0138 point 5).
7. **The public format.** `/request-template.txt` and its JSON Schema say the same as the parser, and a test runs both on the same templates.

### Replacements

| Record | Where it says                                                                                                     | Read                                                                                                                                                                                              |
| ------ | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0119   | Point 3, as 0123 replaces it: "with an optional top-level `group`, a boolean that defaults to false"              | And an optional top-level `max` beside `"group":true` (points 1 and 3).                                                                                                                           |
| 0119   | Point 7, as 0123 replaces it: "a `group` that isn't a boolean is such a failure"                                  | So is a `max` that isn't a whole number from 1 to 100, or has no `"group":true` beside it (point 3).                                                                                              |
| 0119   | Point 8, as 0123 replaces it: "A template holds the fields and, optionally, A group as the pick step 2 starts on" | And, for a group, the number "Stop after" starts at (point 1).                                                                                                                                    |
| 0119   | Point 9, as 0123 replaces it: "From the template's fields and its pick"                                           | And its number (point 5).                                                                                                                                                                         |
| 0119   | Point 10, as 0123 replaces it: "`group` only when step 2's pick is A group"                                       | And `max` as point 4 says.                                                                                                                                                                        |
| 0119   | Point 13, as 0123 replaces it: "It carries labels, options and whether the form is for a group"                   | And how many submissions a group's link takes (point 6).                                                                                                                                          |
| 0123   | Decision: "It sets only the pick that step 2 starts on"                                                           | True of `group`. `max` sets the number (point 1).                                                                                                                                                 |
| 0123   | Point 4: "`"group":true` when it is A group, and no key when it is One person"                                    | The same, and `max` for a group whose number is from 1 to 99 (point 4).                                                                                                                           |
| 0123   | Point 5: "starts from the template's fields and its pick"                                                         | From the template's fields, its pick and its number (point 5).                                                                                                                                    |
| 0138   | Point 1: "It starts at 100"                                                                                       | It starts at the template's `max` when the page opened from a template link that has one, else at 100 (point 1).                                                                                  |
| 0138   | Point 2: "a new request starts at 100 again"                                                                      | At the template's `max`, else at 100 (point 5).                                                                                                                                                   |
| 0138   | Point 5: "The number stays in the tab"                                                                            | It can also be in a template link, and so wherever that link is: the address bar, history, the clipboard or a chat. It is still not in the request link, FORM or any signaling message (point 6). |
| 0138   | Consequences: "a template link can't carry the number (FID-844)"                                                  | It can (point 1).                                                                                                                                                                                 |

## Consequences

- An agent, or anyone, can hand over one link that sets up a poll for a known number of answers. The user still checks it and presses Continue and Add link.
- A page loaded from before this change ignores the key and starts at 100. Its link then closes later than the template asked, never sooner, and its user sees the number before Add link.
- A link that already had a `max` key, which every page ignored until now, is read by these rules. No link that the page's button wrote has one.
- A stranger's template can set a small number, which closes the link early. Step 2 shows it before Add link.
- Anyone who reads a template link also reads the number.
- `fidant request` takes no template link (FID-835), so `apps/cli`'s version, `MINIMUM_CLI` and `apps/cli/src/parity.ts` stay.
