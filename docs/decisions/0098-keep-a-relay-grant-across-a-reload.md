# 0098: The recipient's page keeps a relay grant across a reload

- Status: Accepted
- Date: 2026-12-06
- Linear: FID-719
- Features: relay

This record amends 0097 (`0097-recipient-relay-on-a-granted-join.md`), which is not superseded. Read the parts of it listed under "What it amends" with the replacements given there. It changes nothing in what counts as a leak (0001 and the records that amend it): no message, field or log line is new, and keys and file data go where they went before.

## Context

- Since 0097, the recipient's page starts an attempt that follows a grant with the relay's TURN servers, and remembers the grant through "Try again". A reload forgets it.
- On a link the `fidant` command granted, a reloaded page gets `joined` with `turn` but starts with STUN only. It sets no stall timer, because it has TURN URLs, and waits for a `restart-offer` that the command can't send. A recipient that reaches the relay only over TCP or TLS on 443 then can't connect.

## Options considered

| Option                                                                      | For                                                                                                               | Against                                                                                                                                        |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep the grant in the tab's session storage, beside the join token (chosen) | A few lines in the page. No new message, and no change to the command or the server.                              | A grant that our server forged (0097, Consequences) now lasts until the tab closes instead of until it reloads.                                |
| The recipient asks again when nothing connects after a reload               | Keeps nothing in storage.                                                                                         | A new stall timer and ask on the recipient's side, one more round before the file moves, and the command must answer an ask it now never gets. |
| Wait for ICE restart in the command (FID-718)                               | The command would then send a `restart-offer`, and the reloaded page would add its relay as it does page to page. | `node-datachannel` can't restart ICE (0041), and no date is known.                                                                             |

## Decision

- When the recipient's page sees a grant (an attempt started by `refused` with `turn`, or one that starts with the relay), it writes `grant:<link ID>` with the value `1` to the tab's session storage, beside its `token:<link ID>`. On every attempt it counts the link as granted when that entry is there (`readGrant` in `apps/web/src/receive/ReceivePage.tsx`). So a reload, like "Try again", starts the next attempt with the relay, as 0097 says.
- The entry holds only the link ID, which the address and the token's entry already hold, and no key. It lives as long as the tab: closing the tab ends it, and a tab the browser copies session storage into, such as a duplicated tab, gets a copy. Where storage is blocked, the page keeps the grant only until it reloads, as before.

### What it amends

| Where                                                                                                                                                                                                                     | Read                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0097, Decision: "The page keeps that it saw a grant until it reloads, so "Try again" keeps it."                                                                                                                           | The page keeps that it saw a grant in the tab's session storage, so "Try again" and a reload keep it, until the tab closes (0098).                                                                                                                                                       |
| 0097, its replacement for 0036: "and so every later attempt on the link until the page reloads (0097)"                                                                                                                    | and so every later attempt on the link until the tab closes (0097, 0098)                                                                                                                                                                                                                 |
| 0097, its replacement for 0041: "and every later attempt until it reloads (0097). ... A recipient's page that reloads after the grant starts with STUN only again, and then only the command's relay address is offered." | and every later attempt until the tab closes (0097, 0098). A reload keeps the grant.                                                                                                                                                                                                     |
| 0097, Consequences: "A recipient's page that reloads after a grant forgets it and starts with STUN only again. ... (FID-719)."                                                                                            | A recipient's page that reloads after a grant keeps it, so it starts with the relay again, page to page and from the command. A new tab on the same link starts with STUN only, as a first attempt does, except a tab the browser copies session storage into, such as a duplicated tab. |
| 0097, Consequences: "The recipient's page then starts its next attempt with that relay, and every later one until it reloads"                                                                                             | The recipient's page then starts its next attempt with that relay, and every later one until the tab closes                                                                                                                                                                              |

## Consequences

- A recipient's page that reloads after the command granted the relay reserves its own relay address again, so a recipient that reaches the relay only over TCP or TLS on 443 still gets the file. `apps/e2e/tests/cli-relay.spec.ts` checks it with a recipient that can use only the relay and reloads after the grant.
- A grant our server forged on a link lasts until the tab closes, so the page reserves a relay address on every attempt in that tab, reloads included. What the relay sees is unchanged (0097). FID-721 would let the page take the relay only from a grant the sender sealed, on a host it knows.
- The recipient's browser keeps one more session-storage entry per granted link, `grant:<link ID>`, until the tab closes.
