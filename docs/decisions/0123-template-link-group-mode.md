# 0123: A template link can carry group mode

- Status: Accepted
- Date: 2026-12-09
- Linear: FID-815
- Features: request

This record amends 0108 (`0108-group-requests.md`) and 0119 (`0119-request-form-templates.md`): read the points of them that "Replacements" below lists with those replacements, from FID-815's merge. It changes nothing in what counts as a leak (see point 6).

## Context

- A template link, `/request#t=<JSON>`, fills step 1 of the request page with fields (0119). Who submits, One person or A group, is picked per link in step 2 (0112 point 1), and 0119 point 8 left that pick out of the template.
- In FID-746's demo, an AI agent wrote a correct template link for a lunch poll. It still had to tell its user to pick A group under "Who submits". A user who misses that step makes a link for one person, so only one colleague can answer.
- `parseTemplate` in `packages/transfer/src/form.ts` reads only `v` and `fields` at the top level and ignores any other key (0119 point 3).
- Any form may get a group link, with file fields too (0116 point 1), so no template's fields conflict with A group.

## Options considered

| Option                        | For                                                                                                                      | Against                                                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Leave it out, as 0119 point 8 | Nothing to build. A template is only a form.                                                                             | Whoever shares a template for a poll must also say which button to press, and a missed pick gives a link that only one person can answer. |
| An optional `group` in `v` 1  | One link sets up the whole poll. Links already made keep working. A page from before this change still reads the fields. | Such a page ignores the key and starts on One person, without saying so. The template carries a step-2 choice.                            |
| `v` 2 with `group`            | A page that can't read `group` says so instead of ignoring it.                                                           | Such a page refuses the whole link, fields included. The page must read two versions.                                                     |

## Decision

An optional `group` in `v` 1. It sets only the pick that step 2 starts on.

1. **The key.** `{"v":1,"group":true,"fields":[...]}` starts step 2 on A group. With `"group":false`, or without the key, step 2 starts on One person, as today.
2. **A starting pick, not a lock.** The requester can change the pick for each link before Add link, so 0112 point 1 holds. The template doesn't carry the safety-number toggle (0120 point 2), which still starts on Link.
3. **Checking it.** A `group` that isn't `true` or `false`, such as `"yes"`, `1` or `null`, makes the whole link invalid, as a wrong `multi` does (0119 point 7).
4. **Copying it.** Copy template link in step 1 writes the pick that step 2 has at that moment: `"group":true` when it is A group, and no key when it is One person. Before Continue, that is the opened template's pick, or One person. A copied One person template is the same link as before this record. Step 1 gets no new control.
5. **Starting over.** A new request on the page starts from the template's fields and its pick, not from the last link's pick.
6. **The leak model.** No exception is added or widened. The key says only whether the form is for a group, which is none of 0001's classes, and it sits in the fragment, which a browser never sends (0119 point 13). What the server sees of a group link it makes is as before: its `join` carries `group` (0118 point 2).

### Replacements

| Record | Where it says                                                                                                                              | Read                                                                                                                                           |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 0108   | Point 1: "the requester picks One person (the default) or A group"                                                                         | One person is the default unless the page opened from a template link with `"group":true` (0123 points 1 and 5).                               |
| 0119   | Point 3: "`{"v":1,"fields":[...]}`, where each field is a named object"                                                                    | The same, with an optional top-level `group`, a boolean that defaults to false (0123 point 1).                                                 |
| 0119   | Point 7: "Any failure makes the whole link invalid"                                                                                        | The same, and a `group` that isn't a boolean is such a failure (0123 point 3).                                                                 |
| 0119   | Point 8: "A template holds the fields, as step 1 builds them, not the One person or A group pick, which stays a choice per link in step 2" | A template holds the fields and, optionally, A group as the pick step 2 starts on. It stays a choice per link in step 2 (0123 points 1 and 2). |
| 0119   | Point 9: "Request another file starts again from the template's fields"                                                                    | From the template's fields and its pick (0123 point 5).                                                                                        |
| 0119   | Point 10: "It writes `options` only for a choice field and `multi` only when it is true"                                                   | The same, and `group` only when step 2's pick is A group (0123 point 4).                                                                       |
| 0119   | Point 13: "A template link carries labels and options, which are the requester's own text and none of 0001's classes"                      | It carries labels, options and whether the form is for a group, none of them one of 0001's classes (0123 point 6).                             |

## Consequences

- An agent, or anyone, can hand over one link that sets up a whole poll. The user still presses Continue and Add link.
- A page loaded from before this change ignores the key and starts on One person, so its user picks A group by hand, as today.
- A link that already had a `group` key, which every page ignored until now, is read by these rules. No link that the page's button wrote has one.
- A stranger's template can start step 2 on A group, where anyone with the link can submit and there is no key fingerprint or safety number to check. Step 2 shows the pick, with a note that says anyone with the link can submit and that there is no fingerprint, before Add link. The requester checks who submits as well as the fields.
- Anyone who reads a template link also reads whether it is for a group.
- `fidant request` still takes no template link (FID-759), so `apps/cli`'s version, `MINIMUM_CLI` and `apps/cli/src/parity.ts` stay.
- `docs/how-fidant-works.md`, the web text that explains the template link, the public format and its example change in the same pull request.
