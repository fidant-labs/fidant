# 0108: One request, many senders

- Status: Proposed
- Date: 2026-12-07
- Linear: FID-748

## Context

- A request is one-to-one. The requester's page, Request a file at `/request` (`/sv/be-om`), makes a link ID and a key pair, shows `/s/<link ID>#<public key>`, and waits with a held `join` (0074, 0084, 0105). Each submitter makes its own key pair, hosts the link ID and sends its public key in its first `relay`, so every pairing has its own ECDH shared bits and request secret (0063, 0071). The page pins the sender's key at its first ACCEPT (0084 point 5, as 0107 point 11 amends it). Once the file or secret has arrived, it closes its socket and never joins again (0084 point 9). `fidant request` does the same and ends its run (0106).
- Some requests go to a group: a lunch order where each colleague picks a dish (FID-746), or onboarding documents from a class of new hires. Today that is one request link per person, with a page or a `fidant request` run kept open for each.
- What the server allows, in `apps/server/src/signaling.ts`:
  - One host per link ID. A second socket that hosts it gets `error` `already-hosted`, and the sender controller hosts again after 5 s (`REHOST_AFTER_MS`) until the first socket lets go.
  - One waiting `join` per link ID. A second gets `refused` `busy`.
  - At most 8 parked joins per client address (`parkedPerAddress`), so a ninth waiting request from the same network gets `busy` and retries every 5 s until one of the 8 ends.
- Since 0107 point 9, the submit page at `/s/` hosts the link as soon as it opens and holds it while its user fills in the form. While one submitter's page is open, every other submitter on the same link gets `already-hosted`.
- What the server sees of a request: the link ID's first 6 characters in its `parked`, `joined` and `relay` log lines, kept 14 days, the sizes of the relayed messages, and the sender's public key in its first `relay`, which is not secret (0071). It never sees a form's labels, a file or a key in class K.

## Options considered

For each option: what the requester must keep open, what the server sees, and what changes in `docs/how-fidant-works.md` and the leak model (0001 as 0071 amends it).

### A. Keep it one-to-one

A group request is one link per person. The page, or an agent running `fidant request` once per person, makes them in bulk.

| For                                                                                                                                   | Against                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No change to the pin, the close or the protocol. Each link reaches exactly one person, so a stranger can't answer in someone's place. | The requester hands out a different link to each person, which a group chat or a mailing list can't do. Each link is its own parked join, so a group of more than 8 on one network needs `parkedPerAddress` raised. Bulk links on the page need a new list view anyway, and every one keeps the page open. |

- Keeps open: one page (or one CLI run) holding one parked join per person.
- The server sees: one link ID per person, each parked, joined and relayed as today.
- Docs and leak model: `docs/how-fidant-works.md` says a group request is one link per person. No change to the leak model.

### B. One link, many senders, one at a time

The requester chooses, when making the request, to collect from many people. After each answer the page parks on the same link ID again, pins each sender's key only for its own answer, and lists the answers. The submit page reads FORM, lets go of the link, and hosts again only at Submit, so a person filling in the form doesn't hold the link while others wait.

| For                                                                                                                                                                                                                                                           | Against                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One link in a group chat collects every answer. No server or protocol change: senders take turns through `already-hosted` and the 5 s re-host, and the page holds one parked join however large the group. Each answer still has its own key pair and secret. | Anyone with the link can answer, as many times as they like, and the requester tells answers apart only by the sender's unverified name and fingerprint. It changes 0084's pin and its close after the file. Senders queue: one who presses Submit while another's transfer runs waits for it. The submit page's let-go-then-host-again is new sender behaviour, so the CLI's `fidant submit` follows. |

- Keeps open: one page (or one CLI run) for as long as it collects, with one parked join between answers.
- The server sees: the same link ID parked and joined once per answer, so it can count the answers and see when each came, from the 6-character prefix in its logs. Link IDs and timestamps are on 0001's "Not secret" list, so this is metadata, not a leak, and `docs/how-fidant-works.md` says so under "Every path and its traces".
- Docs and leak model: each answer's shared bits and request secret are class K, as 0071 says for one answer. No exception is added or widened.

### C. Out of scope

Fidant moves files and secrets. A group's answers that aren't secret, such as a lunch order, belong in a form or poll tool. The docs and FID-747's agent section say so, and FID-746's demo uses one link per person or drops the group.

| For                                                                              | Against                                                                                                                                                               |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nothing to build. Group answers that need no end-to-end encryption go elsewhere. | Groups that do send secrets, such as new hires' signed contracts or ID numbers, are left with A's one link per person, with no bulk tool and the 8-per-address limit. |

- Keeps open: as A.
- The server sees: as today.
- Docs and leak model: no change, apart from the sentence that says group requests are out of scope.
