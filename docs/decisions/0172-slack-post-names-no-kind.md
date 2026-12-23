# 0172: The Slack post doesn't say what was sent

- Status: Accepted
- Date: 2026-12-23
- Linear: FID-965
- Features: chat

This record amends 0032 (`0032-slack-and-mattermost-commands.md`) and 0110 (`0110-one-send-page.md`): read the sentences of them that "Replacements" below lists with that replacement, from FID-965's merge.

## Context

A post from the send page into a Slack channel starts with a line that mentions the sender and says "shared a secret with Fidant:" or "shared a file with Fidant:" (0032, 0110). Since FID-774 one send can hold up to 10 items, one of them a secret. The post said "a file" for all of them except a secret sent alone, which is untrue for several files and for files with a secret. Slack keeps the post, and everyone in the channel reads it.

## Options considered

| Option                                                                   | For                                                                                       | Against                                                                                                                     |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| A. Name what goes: "a file", "files", "a secret" or "files and a secret" | The channel knows what to expect                                                          | Slack and the channel learn whether several items went and whether one is a secret, before anyone has accepted the transfer |
| B. One line for every send, "shared something through Fidant:" (chosen)  | True for every send. Slack and the channel learn less than before. No branch in the code. | The channel no longer sees that the link holds a secret or a file                                                           |

## Decision

The post's first line is the same for every send: `<@USER_ID> shared something through Fidant:`, and in Swedish `<@USER_ID> delade något via Fidant:`. It says "through", because "shared with Fidant" can be read as shared with the company. The receive page says as little before Receive: "You've been sent something" (0111).

### Replacements

| Record | Where it says                                                                                                                                                               | Read                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 0032   | "The post": the first line says "shared a secret with Fidant:" or "shared a file with Fidant:", "delade en hemlighet med Fidant:" or "delade en fil med Fidant:" in Swedish | It says "shared something through Fidant:", "delade något via Fidant:" in Swedish, whatever is sent |
| 0110   | Point 3: "The post's first line names what the sender sent, a file or a secret, not a mode", and the rows of "Replacements" about 0032's "The post"                         | The post's first line is the same whatever is sent                                                  |

## Consequences

- No exception to the invariants is added or widened: the post holds the link and the mention as before, and says less.
- Slack still learns which command was run, `/fidant-secret` or `/fidant-file`, but not what the sender then chose to send.
