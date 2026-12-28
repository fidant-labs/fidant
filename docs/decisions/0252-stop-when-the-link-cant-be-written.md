# 0252: The CLI stops when nobody can read its link

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1061
- Features: cli, send, request

This record adds to 0061 (`0061-print-links-for-scripts.md`), 0070 (`0070-several-recipients-without-the-menu.md`), 0080 (`0080-add-a-recipient-without-the-menu.md`) and 0106 (`0106-cli-request.md`) what happens when a link doesn't reach stdout. None of them says it.

## Context

- `fidant send --print-links` and `fidant request` hand out a link only on stdout. When its reader had gone, as in `| true`, or stdout was closed (`>&-`), the CLI said "Send this link to the recipient", waited for the whole `--wait`, 10 minutes by default, and exited with 124.
- With `--to` twice and `| head -1`, the second link was lost in the same way.
- Node opens `/dev/null` in place of a closed stdout, so the CLI can't tell the two apart.

## Options considered

| Option                                                 | For                                                              | Against                                                                                           |
| ------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| A. Go on and wait, as before                           | Nothing changes                                                  | A script waits for a person who never got a link, and 124 blames them                             |
| B. Stop at once, all links or none                     | The script hears at once what is wrong, before anyone has a link | With several names, a link that did get out stops working too                                     |
| C. Go on with the links that got out, stop if none did | A link that got out is served                                    | The script gets fewer links than it asked for and hears of it only at the end, perhaps much later |

## Decision

Option B.

1. **A link that can't be written ends the run at once**, with exit 1 (0057: anything else that stops the CLI) and the reason on stderr. That holds for each link that `fidant send` prints at its start and for `fidant request`'s. It happens before the CLI says to send the link on.
2. **`/dev/null` counts as closed.** Nobody can read a link there either.
3. **A link added with `+`** (0080) ends alone, with the reason and as failed, so the run ends with 21 (0070). The others may be in the middle of a transfer.
4. **A link that was written stays valid**, also when its reader ends right after, as `head -1` does with one link.
5. Only links count. When a saved file's path can't be written, the CLI goes on, since the file is there.

## Consequences

- A run that would have ended with 124 after `--wait` now ends with 1 at once.
- A pipe takes a line even if its reader ends without reading it. Then the CLI can't know, and waits as before.
