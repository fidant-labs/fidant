# 0074: A request page's join waits for its sender

- Status: Accepted
- Date: 2026-12-03
- Linear: FID-642
- Features: request, signaling

This record amends 0018 (`0018-restart-warm-up-window.md`): read the "Starting" bullet of its Decision with the replacement under "Replacement to 0018" below, from FID-642's merge. It changes nothing in what counts as a leak.

## Context

- 0063 (`0063-send-from-ci.md`) chose request links. The recipient's request page is open before the job runs, so it joins a link nobody hosts yet. Today's server refuses such a `join` with `unknown`, or with `starting` in its first `STARTING_MS` (`join()` in `apps/server/src/signaling.ts`, 0018).
- 0063 chose a held `join` for this and left its details to the server issue: how the page learns it is held, what a second guest gets, the caps, and how the job tells `already-hosted` from another socket apart from `already-hosted` from its own old socket.
- The server answers `already-hosted` to a `host` for a link another socket holds (`host()`). After the job's socket drops, the server may still hold the old socket for up to about a minute, until the heartbeat ends it (`HEARTBEAT_MS`, 0033), and for up to `TAKEOVER_MS` more when an armed attempt's side is held (0033). The command hosts again every `REHOST_AFTER_MS` (5 s) until the link is free (`apps/cli/src/sender.ts`).
- A released command drops a server message that `parseServerMessage` rejects (`packages/transfer/src/signaling-client.ts`). It never sends `join` and never receives `refused`. A new error code or a changed `joined`, `left` or `error` would break it and raise the floor (0055).
- No page or command uses `packages/transfer/src/request.ts` yet (0071). The request page is FID-644 and `fidant --answer` is FID-645.

## Options considered

### What a parked page hears

| Option                                 | For                                                                                                                              | Against                                                                                                                                                     |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A new server message, such as `parked` | The page knows it is held.                                                                                                       | A new message type in the protocol and both parsers. A page can't act on it: it waits either way.                                                           |
| Silence (chosen)                       | No new message. A refusal still comes at once, so a page that hears nothing is held. The pairing ends the silence with `joined`. | A page can't tell a held join from a slow server. A server from before this record answers `bad-message` to the unknown field and closes the socket (0006). |

### A second page for the same link

| Option                                              | For                                                                        | Against                                                                          |
| --------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| The newer page replaces the parked one              | A page reopened in a second tab takes over.                                | Anyone with the request link can push the recipient's page out, again and again. |
| The first one wins, the second gets `busy` (chosen) | The same rule as a bound link today. The recipient's page keeps its place. | A second tab of the same request waits on `busy` until the first one closes.     |

### Telling the job's old socket from another sender

| Option                                                                                                                  | For                                                                                                                                        | Against                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The server tells them apart, with a new error code or a token per host                                                  | The job learns at once that another sender took the request.                                                                               | A new `ErrorCode`, or a field in a message the released command receives, which raises the floor (0055). The server can't prove ownership without new state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| The server doesn't, and the page pins the first sender's key (chosen for the server; the pin is recommended to FID-644) | No server or protocol change. The pin stops a key swapped at a rejoin (0031) or a takeover (0033), by a racing sender or a hostile server. | The job learns of a takeover only from the page or a time limit, not at once. A key swapped at the first pairing is caught only by the optional 128-bit key fingerprint (0063). A CI re-run after a failed first run has a new key pair, so a page that pinned the first run's key would refuse it for good: the page needs a cheaper way back, such as a "start over" action that clears the pin before the file arrives. A pin that ends when the paired sender leaves before `META` would give up the rejoin protection, leaving only the fingerprint. Whoever hosts first gets pinned, a stranger with the request link included. |

### When a park ends

| Option                                 | For                                                                                                  | Against                                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A server timeout                       | Frees the server's memory from forgotten tabs.                                                       | The page must then join again, and a new rule needs a length. The socket caps already bound what a page can hold. |
| No timeout: the socket's life (chosen) | One rule: the park lasts while its socket is open. The heartbeat ends a dead socket within a minute. | A forgotten tab holds its link and one of its address's park slots until it closes.                               |

## Decision

1. **The field.** `join` gains an optional field `wait`, whose only value is `true`. Any other value, or `wait` together with `token`, is a parse error. Only the request page sends it. A `/r/` join never carries it, and keeps 0018's `unknown` and `starting`.
2. **Parking.** A `join` with `wait` for a link nobody hosts is parked, in the warm-up window too: it never gets `starting`. The server keeps one parked socket per link, as a guest whose `waiting` is that link, with its attempt ID. It sends nothing back and adds no server message. It logs one line, `parked`, with the link cut to 6 characters, as `joined` does. In every other case a `join` with `wait` is a plain `join`: a hosted link pairs at once, and a bound link, a held side (0033) or a link over `pairingsPerLink` gets `busy`.
3. **Pairing.** When `host()` takes a link that has a parked socket, the server pairs it through the same code as `join()`: `joined` to the guest first, then the host, one pairing toward `pairingsPerLink`, the link added to the links that take no email, a `joined` line after the `host` line, and `turn-up` to both when the host allows no relay and the relay is up. A link already at `pairingsPerLink` in this heartbeat window gives the parked socket `busy` instead, logged as `refused` with reason `busy`, and its park ends.
4. **One per link.** A `join` with `wait` for a link that already has a parked socket gets `busy`, logged as `refused` with reason `busy`. The first page keeps its place.
5. **A cap per address.** `LIMITS.parkedPerAddress` is 8. A park over it gets `busy`. The socket caps still apply.
6. **How a park ends.** On pairing, when its socket closes with any code, or when the server stops. There is no server timeout. A close frees the link and logs nothing, and nothing is held as in 0033, since a parked page has no armed attempt.
7. **After pairing.** The parked socket is an ordinary bound guest. If the host leaves, it gets `host-gone` and is unbound as today, and it is not parked again. 0033's holds and takeovers apply unchanged.
8. **Roles while parked.** A parked socket gets `wrong-role` on `host`, `already-joined` on any `join`, `not-on-link` on `relay`, and a refused `resume`.
9. **`already-hosted` stays as it is.** The server doesn't tell another socket's `already-hosted` from the job's own old socket's, and no `ErrorCode` is added. This point decides only that server rule. For the page and the job this record recommends the following, which FID-644 and FID-645 settle. The request page, once paired with a first sender's public key, refuses every other key on that request across rejoins (0031) and takeovers (0033), with a way back for a CI re-run, such as a "start over" action that clears the pin before the file arrives (see the option's costs above). The job keeps one key pair for its run and reads `already-hosted` as possibly its own old socket. It hosts again every `REHOST_AFTER_MS` and reports the request as taken, with exit 1, only when the page tells it, or after a limit longer than 2 × `HEARTBEAT_MS` + `REHOST_AFTER_MS`, 65 s; 2 minutes also covers a 30 s hold (0033).
10. **The floor stays.** No message the released command receives changes: `joined` keeps its shape, `refused` goes only to guests, and no `ErrorCode` is added. `MINIMUM_COMMAND` and `apps/cli`'s version don't move.
11. **The leak model.** `wait` is a boolean. The `parked` line carries only the link's first 6 characters, which `joined` already logs. Neither is a secret under 0001 as amended.

### Replacement to 0018

| Where 0018 says                                                                                                                                                                            | Read                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decision, "Starting": "For `STARTING_MS` after the server starts, a `join` for a link nobody hosts gets `starting` instead of `unknown`; a link with a recipient bound still gets `busy`." | The same for a `join` without `wait`. A `join` with `wait` for a link nobody hosts is parked, during the window and after it, and gets `busy` when the link already has a parked socket or its address is over `parkedPerAddress` (0074). |

## Consequences

- The server keeps, while a parked socket is open, its link ID, attempt ID and socket, and a count of parked sockets per address. It logs one `parked` line per park. FID-642's pull request also adds `parked` to `LOG_EVENTS` in `packages/protocol/src/signaling.ts` and to "Every path and its traces" in `docs/how-fidant-works.md`, with the `/how/traces` text in `en.ts` and `sv.ts`.
- A plain `join` for a link that has only a parked socket gets `unknown` after the window, as for any link nobody hosts.
- A forgotten request tab holds its link, and one of its address's 8 park slots, until it closes or the heartbeat ends its socket.
- Anyone who has a request link's link ID, which the link carries in its path, can hold the link's one waiting slot for as long as their socket is open. The recipient's page is then refused with `busy`, and the first sender to host the link pairs with them instead of the page. They learn nothing from it: without the recipient's private key they can't derive the request secret.
- The page issue (FID-644) owns, and settles from point 9's recommendation: the first sender's key pinned across rejoins and takeovers, with its way back for a CI re-run, a loop that joins again after `busy`, the waiting state, a `parked` kind in `apps/web/src/lib/trace-log.ts`, and what the page does when a server from before this record answers `wait` with `bad-message` and closes the socket (0006).
- The command issue (FID-645) owns, and settles from point 9's recommendation: one key pair per run, and the `already-hosted` limit.
- This record changes nothing in what counts as a leak, so `AGENTS.md`'s list of records that amend 0001 doesn't name it.
- 0063's open point on `already-hosted` is settled for the server by point 9; FID-644 and FID-645 settle the page's and the job's side.
