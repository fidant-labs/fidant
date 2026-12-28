# 0233: `fidant request` takes a template link

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-835
- Features: request, cli

This record amends 0001 (`0001-e2e-tests-and-leak-model.md`), 0119 (`0119-request-form-templates.md`), 0123 (`0123-template-link-group-mode.md`), 0225 (`0225-template-link-submission-limit.md`) and 0232 (`0232-cli-request-texts-and-choices.md`): read the points of theirs that "Replacements" below lists with those replacements, from this record's merge. It changes what counts as a leak (point 8), so it widens the entry of `fidant request` in `docs/invariant-exceptions.md`. It merges as Proposed, with the code it describes, and a later pull request sets it to Accepted once a maintainer has agreed to it.

## Context

- A template link, `/request#t=<JSON>`, opens the request page with its form filled in (0119). It can also say that the request is for a group (0123) and how many submissions a group's link takes (0225). `parseTemplate` reads it as untrusted input, all or nothing.
- `fidant request` builds the same kinds of form from flags (0134, 0232), so a long form is a long command.
- Anyone can write a template link. On the page the requester sees the fields, who submits and the number before Add link. In the CLI, `--group` turns off the question before saving (0128, 0132).
- A template link holds labels, options, the group and the number. It holds no key and no name.

## Options considered

### How it is given

| Option                                                         | For                                                                         | Against                                                                                         |
| -------------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| A. An option, `--template <link>`                              | One meaning for each argument. A damaged link gets an error about the link. | One more word to type.                                                                          |
| B. The first argument, as `fidant submit` takes a request link | Short.                                                                      | The first argument of `fidant request` is the folder. A damaged link would be read as a folder. |
| C. On stdin                                                    | Keeps the labels out of the shell's history.                                | Labels given with flags are there anyway, and stdin answers the questions in a terminal.        |

### With the flags that ask for something

| Option                                        | For                                       | Against                                                              |
| --------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------- |
| D. Refuse the mix                             | Plain: the request is the template.       | To add a field, someone writes a new template.                       |
| E. Add the flags' fields after the template's | One command can extend a shared template. | Where they go in the form has to be learnt. No one has asked for it. |

### A template for a group

| Option                                          | For                                                                                                       | Against                                                                                            |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| F. The run needs `--group` too, or stops        | Only the requester's own command turns on a mode that takes answers from anyone and saves without asking. | One more word for a group's template.                                                              |
| G. The template turns it on, and stderr says so | The link alone is enough, as on the page.                                                                 | A script or an agent doesn't read stderr in time. A stranger's link would switch off the question. |
| H. Ignore the template's group                  | Nothing to learn.                                                                                         | The requester shares a link that closes after one answer.                                          |

### A template made for another site

| Option                                                                                     | For                                                                                       | Against                                                                        |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| I. Refuse it unless `--origin` names its site, as `fidant submit` does with a request link | The request is made on the site that the link names, and the person has chosen that site. | Someone with their own server and a fidant.se template has to change the link. |
| J. Take the fields from any site's link                                                    | Works more often.                                                                         | A link to another site silently makes a request on fidant.se.                  |

## Decision

Options A, D, F and I.

```
fidant request --template 'https://fidant.se/request#t=...' inbox
```

1. **The option.** `--template <link>` takes the address of the request page, `/request` or `/sv/be-om`, with a template after `#t=`. Every other command refuses the option with exit 2.
2. **The same request as the page.** `parseTemplate` reads the link, under the page's rules. The page trims labels and options before it sends them, and the CLI now does so with the same function, `trimFields`. A template that no longer makes a valid form once it is trimmed is refused. On the page its user can correct it. From the fields on, the run is that of the flags (0232).
3. **No mix.** `--template` works with none of `--file`, `--text`, `--choice`, `--multi-choice` and `--secret`.
4. **What wins.** A flag does.
   - `--group`: a template with `"group":true` needs it, and the CLI stops with exit 2 without it. With a template for one person, `--group` makes the link a group's, as the pick on the page does.
   - `--stop-after` wins over the template's `max`. Without the flag the template's number holds, and without either 100.
   - `--from` is only a flag: a template holds no name (0145).
5. **The site.** The link's origin must be the CLI's, `https://fidant.se` or `--origin`. Otherwise the CLI stops with exit 2 and names the `--origin` to pass. Nothing is fetched from the address in the link.
6. **What it asks for, first.** When stderr is a terminal, the CLI prints the template's fields and options there before it contacts our server and before there is a request link. Each line starts with the CLI's own words, "The template asks for: " or " Option: ", and goes through `printable()`. Labels and options can hold no line break or control character (`isLabel`), so a template can't make a line that looks like the CLI's own. When stderr is no terminal, nobody is there to read it, and nothing is printed. Flags print nothing first, because the requester wrote them.
7. **In the wrong place.** A template link given as an argument to any command, `fidant request` included, stops it with exit 2 and a line that says to give it to `fidant request` after `--template`. No error shows a template link or anything from it but its origin. An argument of `fidant request` that starts with a dash that is no hyphen, which some chats make of `--`, stops it with exit 2 too, and the error says that options start with two hyphens.
8. **The leak model.** A label or an option may be on the command line inside the template link too, in the places that 0232 point 9 gives for the flags. The labels and options may also be on stderr when that is a terminal, before the request is made (point 6), so in its scrollback and in any recording of it. Nothing else changes: a template link holds no key, and it reaches no server.
9. **Versions.** No frame, message or link changes, so `MINIMUM_CLI` and `FRAME_VERSION` stay. The CLI now reads the template's format too. A later change to that format has to consider released CLIs as it does a page that is already open: an unknown `v` or kind is refused, and an unknown key is ignored.

### Replacements

| Record | Where it says                                                                                                       | Read                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 0001   | Class M, as 0232 reads it: except the labels and options of `fidant request`, in the places that 0232 point 9 lists | The same, and in the places that 0233 point 8 adds.                                     |
| 0119   | Point 11: `fidant request` "can take the same JSON later"                                                           | It takes the template link, with `--template` (0233 point 1).                           |
| 0119   | Consequences, as 0134 reads it: "`fidant request` takes no template link until FID-835"                             | It takes one (0233 point 1).                                                            |
| 0123   | Point 2: "A starting pick, not a lock."                                                                             | True on the page. In the CLI the requester has to say `--group` as well (0233 point 4). |
| 0225   | Point 2: "A starting value, not a lock."                                                                            | In the CLI too: `--stop-after` changes it (0233 point 4).                               |
| 0225   | Consequences: "`fidant request` takes no template link (FID-835)"                                                   | It takes one (0233 point 1).                                                            |
| 0232   | Point 8: "`--secret` works with none of the four flags"                                                             | Nor with `--template` (0233 point 3).                                                   |
| 0232   | Point 9: "The CLI prints no option as such"                                                                         | Except a template's options, on stderr when that is a terminal (0233 point 6).          |
| 0232   | Consequences: "`fidant request` still has no template link (FID-835)"                                               | It has one (0233 point 1).                                                              |

## Consequences

- A team, or an agent, can keep one link for a form and use it on the page and in the CLI.
- Accepted limit: a script or an agent gets no list of what a template asks for. It can read the link, which is JSON.
- Accepted limit: a stranger's template can ask for something the requester wouldn't, such as a password. In a terminal the requester sees it before there is a link to pass on, and the CLI doesn't wait for an answer.
- A template that is copied from the page while A group is picked needs `--group` in the CLI.
- `/llms.txt` names `--template` only once a release has it (0222 point 8).
