# 0230: File paths and names on the command line of the sending commands

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-898
- Features: send, request, cli, handoff

This record amends 0001 (`0001-e2e-tests-and-leak-model.md`), 0041 (`0041-send-from-the-command-line.md`), 0046 (`0046-command-signaling-name-and-type.md`), 0063 (`0063-send-from-ci.md`), 0070 (`0070-several-recipients-without-the-menu.md`), 0079 (`0079-watch-to-names-in-the-commands-leak-check.md`), 0080 (`0080-add-a-recipient-without-the-menu.md`) and 0096 (`0096-line-and-paragraph-separators-in-names.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-898's merge. It changes what counts as a leak: it allows what the CLI has done since it could send. So it adds an entry to "File content, names, metadata and keys" in `docs/invariant-exceptions.md` and joins the records that "What counts as a leak" there lists.

## Context

- The first invariant in `AGENTS.md` says that file names and file metadata are never logged. 0001 puts a file's name, its exact size and the recipient labels in class M, "Allowed nowhere, except the receipt exception for the file name.", and 0012 adds the sender's typed name in peer-to-peer mode.
- `fidant send`, `fidant submit` and `fidant browser` take the file's path as an argument. `fidant send` also takes `--to` and `--from`, and `fidant submit` takes `--from`. 0041, 0040 and 0046 list the shell's history and the process list as traces of that, but none of them amended class M, and `docs/invariant-exceptions.md` has no entry. It has one for `--pick` (0130), for `fidant request --file` (0134) and for `fidant request --from` (0145).
- 0041 extended only classes C and K to the memory of the `fidant` process. The file's name and the names of people are there too.
- All that a command takes on its command line, read from `apps/cli/src/main.ts` on 2026-12-28:

| Value                                                           | Commands                                    | Class in 0001     | In the list before this record |
| --------------------------------------------------------------- | ------------------------------------------- | ----------------- | ------------------------------ |
| A file's path, its name included                                | `send`, plain `fidant`, `submit`, `browser` | M                 | no                             |
| `--to <name>`                                                   | `send`, plain `fidant`                      | M                 | no                             |
| `--from <name>`                                                 | `send`, plain `fidant`, `submit`            | M (0012)          | no                             |
| `--from <name>`                                                 | `request`                                   | M (0145)          | yes                            |
| `--file <label>`                                                | `request`                                   | M (0134)          | yes                            |
| `--pick <answer>`                                               | `submit`                                    | C (0130)          | yes                            |
| The request link                                                | `submit`                                    | not secret (0071) | needs none                     |
| The folder's path                                               | `request`, `receive`                        | none              | needs none                     |
| `--origin`, `--signaling`, `--wait`, `--max-size`               | those that take them                        | none              | needs none                     |
| Options without a value, such as `--secret`, `--relay` and `-y` | those that take them                        | none              | needs none                     |

- No command takes a key, a send link or a secret text as an argument. A send link given by mistake is refused by every command, and the message doesn't repeat it (0146). A secret text isn't repeated beside `--secret` or `--pick` (0054, 0130). Without them the CLI can't tell it from a file or an option, and before FID-1032 repeated both on stderr: `fidant send --print-links hunter2pw` printed `cannot read /.../hunter2pw: no such file or directory (ENOENT)`, and `fidant send --hunter2pw` printed `Unknown option '--hunter2pw'`. `fidant browser` printed the same two, and `fidant request hunter2pw` printed `can't save in hunter2pw`. In a CI job that is the job's log.
- The CLI also prints some of these values itself. Tried on 2026-12-28 against a local server, with no terminal: `fidant send --print-links` prints each `--to` name on stdout beside its link and starts its status lines on stderr with it, and prints the size as it sends. `fidant send`, `fidant submit` and `fidant browser` print the path of a file they can't read. `--from` was in neither stream. `ps` showed the path and both kinds of names while `fidant send` ran, plain `fidant` included, and the path and `--from` for `fidant submit`.

## Options considered

| Option                                                                       | For                                                                                                              | Against                                                                                                                                                                   |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. List them, as `--pick`, `--file` and `fidant request --from` are          | The list is then true, and whoever reads only the list learns where the values stay. One record for all of them. | One more entry.                                                                                                                                                           |
| B. Say that they don't belong there, because the machine is the sender's own | No change to the list. The sender types the command and chooses where it runs.                                   | The same is true of the entries that are there. On a CI runner or with an AI agent, others keep the command. The list says it has every exception.                        |
| C. Take them off the command line                                            | No exception.                                                                                                    | A script has no other way to name a file or a recipient. In a terminal, the menu already takes the names of people, so only the path has to be on the command line there. |

## Decision

Option A. The values stay where they are, and the list says so.

1. **Where they may appear.** On the machine the sender runs the CLI on, the path of each file sent, with its name, each `--to` name and the sender's `--from` name may be:
   - in the memory of the `fidant` process, with each file's size and type
   - on the command line, so in the shell's history and, while the CLI runs, in the process list, where other users of that machine can read it
   - where a CI job or an AI agent that runs the command keeps it: the job's definition, input or variable, the agent's transcript, and any log that prints the command. The CI provider, the agent's host and the agent's model provider can read it there.
2. **What the CLI prints.** On its own stdout and stderr, so also in a CI job's log or an agent's transcript:
   - each `--to` name, or one typed after `+` (0080), beside its link on stdout and at the start of its lines on stderr
   - the size of what it sends, unless a secret, a text or a pick goes with it
   - the name or path of a file that can't be read or sent, unless `--secret` or `--pick` is given
   - with `fidant browser`, the file's name when it opens the browser.

   The menu shows the files' names and sizes, the `--to` names and the `--from` name in its terminal, and leaves the `--to` names in the scrollback. Outside the menu, `--from` is never printed.

3. **Nowhere else.** None of them reaches a signaling message, our server, a relay or a request to the origin. The recipient gets the file's name and `--from` encrypted, as before, and never a `--to` name.
4. **By mistake.** A secret text that someone writes as an argument is in the places of point 1, and, without `--secret` or `--pick`, on the stderr of `fidant send`, `fidant submit`, `fidant browser` or `fidant request` too, when the CLI looks for it as a file or a folder and can't use it. The path stays in that message, because a mistyped path is far more common than a secret there, and the person needs to see it. An option that the CLI doesn't have is never repeated, by any command, nor is the value of an option it can't read (FID-1032): the message gives its place on the command line, as in `argument 2 after "fidant" isn't an option of the CLI`. The entry says so, as those for Slack and for request mails do. A send link written as an argument is in the places of point 1 as well, but the CLI refuses it and prints none of it. That is no exception, because the CLI does nothing with it.
5. **How to avoid it.** In a terminal, a sender leaves out `--to` and `--from` and types the names in the menu. To keep the file's path off the command line too, they use the send page.

### Replacements

| Record     | Where it says                                                                                                                                                                                                                      | Read                                                                                                                                                                                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0001       | Class M: "Allowed nowhere, except the receipt exception for the file name."                                                                                                                                                        | As 0032, 0043, 0106, 0132, 0134, 0145 and 0146 read it, and also except the name, path, type and exact size of a file, each `--to` name and the sender's name, with `fidant send`, `fidant submit` and `fidant browser`, in the places that 0230 points 1 and 2 list. |
| 0001       | Class C: "the plaintext bytes. Allowed nowhere outside the sender's and recipients' browsers."                                                                                                                                     | As 0032, 0041, 0043, 0130, 0143 and 0146 read it, and also except a secret text that someone by mistake writes as an argument, in the places that 0230 point 4 lists.                                                                                                 |
| 0041, 0063 | "Neither may appear anywhere else", as 0043 and 0130 read it, and 0063's "neither may appear anywhere else, and on a CI runner that includes the job's log"                                                                        | The same, and also except a secret text that someone writes as an argument by mistake, in the places that point 4 lists.                                                                                                                                              |
| 0046       | "the command line in shell history and, while it runs, in the process list, which other users of the machine can read, holds the file's path, every `--to` name, the `--from` name and the `--signaling` server", as 0130 reads it | The same, and so does what a CI job or an AI agent keeps of the command (0230 point 1).                                                                                                                                                                               |
| 0070       | "a name never leaves the command", and "No name leaves the command."                                                                                                                                                               | A name reaches no request and no signaling message. It is on the command line, and on the CLI's stdout and stderr (0230 points 1 and 2).                                                                                                                              |
| 0079       | "0070 (`0070-several-recipients-without-the-menu.md`) says a `--to` name never leaves the command", and "0070's rule that a name never leaves the command is checked end to end"                                                   | 0070's rule as the row above reads it. The leak checks still check that no name is in a request or a signaling message.                                                                                                                                               |
| 0080       | "a name never leaves the command", and "no name leaves the command"                                                                                                                                                                | As the row for 0070. A name typed after `+` isn't on the command line.                                                                                                                                                                                                |
| 0096       | "a name still never leaves the command"                                                                                                                                                                                            | As the row for 0070.                                                                                                                                                                                                                                                  |

## Consequences

- FID-898 changes no code; FID-1032 stops the CLI from repeating an option it doesn't have (point 4). `docs/invariant-exceptions.md` now names every value of class C or M that a command takes on its command line.
- A new option or argument whose value is of class C, M or K needs an entry there and a record, also when it stays on the sender's own machine.
- The end-to-end leak checks stay as they are. They watch these values as canaries in the server's log and the recorded traffic, and in the CLI's own output they mask only the names that a test expects there.
- `docs/how-fidant-works/` and `/how/cli` already list the shell's history and the process list. FID-898 adds the CI job's definition and what the CLI prints, where they left it out.
- The address that `fidant browser` opens holds a token. Other users of the machine can read it in the process list and use it to take the file until the page has traded it (0040, 0042). The CLI also prints the address, on stdout with `--no-open` and on stderr when it can't open a browser. The token is neither a key nor metadata in 0001, so it has no entry, and this record changes nothing about it.
