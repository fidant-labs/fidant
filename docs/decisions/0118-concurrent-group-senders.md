# 0118: Several senders on one group link at once

- Status: Proposed
- Date: 2026-12-08
- Linear: FID-789

## Context

- Senders on a group link (0108) take turns. The signaling server lets one socket host a link ID: a second that hosts it gets `error` `already-hosted`, and the sender controller hosts again 5 s later (`REHOST_AFTER_MS`). The requester's card keeps one parked `join` with `wait` (0074), and a link holds one parked join (0074 point 4). A `join` with `wait` for a link whose host already has a guest gets `refused` `busy` (0074 point 2).
- Each submitter hosts the group link ID with its own key pair and sends its public key in its first `relay`, so each pairing has its own ECDH shared bits and request secret (0108). The requester's card is the guest, on its own `/signal` socket (0112 point 2).
- After a submission the card parks again at once. After any other end of a pairing, a `refused` `busy` or `used`, or a `host-gone`, it parks again after 5 s (`BUSY_RETRY_MS`, 0108 point 3).
- Since 0116 a group link takes files into the tab's memory at the offer, without a click, up to 32 MiB of files per submission (`MAX_GROUP_FILES_BYTES`), and stops collecting at 100 submissions or once its submissions hold 256 MiB (`MAX_GROUP_LINK_BYTES`). A turn now lasts a transfer of up to 32 MiB, so when many answer at once they wait in line, each up to 5 s after the one before lets go, and a sender that pairs and stalls holds the link from everyone (0116 point 6, FID-790).
- Server limits that bear on this (`LIMITS` in `apps/server/src/signaling.ts`): 10 pairings per link in each 30 s heartbeat window (`pairingsPerLink`), 8 parked joins per client address (`parkedPerAddress`, which the page's 8 waiting links follow, 0112 point 4), and 32 sockets per address (`socketsPerAddress`).
- Only the server parses client messages (`parseClientMessage` in `packages/protocol/src/signaling.ts`), and it rejects a `join` with a field it doesn't know as `bad-message`. A released CLI sends `join` with `wait` only from `fidant request` (`apps/cli/src/receiver.ts`), and never receives a `join`. `fidant submit` hosts the link only for its transfer, and reads `already-hosted` as the page's sender controller does. A group mode for `fidant request` is FID-771, not built yet, and listed in `OTHER_GAPS` in `apps/cli/src/parity.ts`.
- Keep from 0116: files taken into memory without a click, Download per file in the card, and 256 MiB per link.

## Options considered

For each option: what changes on the wire and in the server, what a released CLI meets, and what the server learns.

### A. The server pairs extra hosts on a link that has a parked join

When a link has a parked join and its host already has a guest, a second socket that hosts the link hosts it beside the first and pairs with the parked join, instead of getting `already-hosted`.

| For                                                                                     | Against                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No new message or field. Senders and released CLIs need no change, and get the overlap. | It changes the one-host rule for every link with a parked join, one-person requests and `fidant request` included. There a second host would pair with the requester while the first sender's transfer runs, and a page that pins one sender's key (0084 point 5) would meet the next sender's key on the same request. |

### B. The same, only for a join that says it is a group's

As A, but only for a link whose parked `join` carries a new optional field, `group`, whose only value is `true` and which comes only with `wait`. Only the requester's group card sends it.

| For                                                                                                                                                                                                                                   | Against                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One-person requests and send links keep every server rule they have. Senders are unchanged, so released `fidant submit` gets the overlap. The field is one the server alone parses, so nothing a released CLI sends or reads changes. | The server learns which links are a group's, and how many senders overlap on each. The server maps several hosts to one link ID, so the code that routes `relay`, `refuse`, `path`, `resume` and the holds by link changes. A server from before it answers `group` with `bad-message`. |

### C. One link, K derived link IDs

The group link carries K slots, for example derived link IDs `L/1` to `L/K`, and the card parks one join on each. A sender picks a free slot and hosts it.

| For                                                            | Against                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No server change: each slot is an ordinary link with one host. | K parked joins per card, so 8 waiting group links need `parkedPerAddress` raised K times over. Senders must find a free slot, by trying each in turn, so the submit page, `fidant submit` and the link format change, with a raised `MINIMUM_CLI`. A released CLI keeps taking turns on the first slot. |

### D. Keep turns

Senders keep taking turns, and FID-790 limits how long one holds the link.

| For                                                        | Against                                                                                                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Nothing to build, and the server's rules stay as they are. | A group that answers at once waits in line, up to 32 MiB of transfer and 5 s per sender ahead, and a stalled sender still holds everyone up until its limit. |
