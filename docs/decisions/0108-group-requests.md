# 0108: One request, many senders

- Status: Proposed
- Date: 2026-12-07
- Linear: FID-748

This record merges as Proposed, since nothing it decides is built yet. From the merge of FID-770, which builds it and sets it to Accepted, it amends 0084 (`0084-request-page.md`) and 0107 (`0107-request-forms.md`): read the points that "Replacements" below lists with those replacements. Each replacement but the submit page's (point 4) applies to group requests only. It changes nothing in what counts as a leak (see "Consequences").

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

## Decision

Option B, as a second kind of request with its own level of trust. A one-to-one request stays the one to use when it matters who answers. A group request makes no claim about who answered.

1. **Two kinds of request.** When making a request, the requester picks One person (the default) or A group, and the choice is locked with the form at "Create link".
   - **One person** is the request of 0084, 0105 and 0107, for files and secrets: the pin, the fingerprint and, once requests get one, a verified sender are its checks. Nothing in it changes, apart from point 4 below.
   - **A group** is for polls, lunch orders and other answers where anyone with the link may answer, as often as they like. Its page says so before "Create link", and it has no pin across answers, no fingerprint field and no verified sender.
2. **Text only, for now.** A group request takes only text fields, and choice fields once FID-749 adds them. The page accepts each text answer at its offer, without a click, and lists it as plain text, never as markup, with the sender's name from META marked as not verified. A file answer would need a click to save, and the senders behind it would queue until the requester clicks. File fields in a group request are left to a later issue, if one is ever needed.
3. **Collecting.** After each answer, or a pairing that ends before one, the group page parks on the same link ID again on a new attempt, with the same keys and form, as 0084 point 7 parks it. Each sender's key is pinned only for its own pairing, and the next pairing may bring any key. The page stops collecting when its user presses Stop, at 100 answers, or when the tab closes. It then closes its socket and never joins again. While it collects, it asks before the tab closes or reloads, and its answers live only in the tab's memory.
4. **The submit page lets go of the link while its user fills in the form.** For every request, of either kind, the page at `/s/` hosts the link when it opens, as 0107 point 9 says, and lets go of it once FORM has arrived. Submit hosts it again. On that pairing the page reads FORM again and sends only if the fields are the ones it showed. Otherwise it ends with "This request changed: open its link again". A one-to-one requester's page sees the first pairing end before an offer and parks again at once (0084 point 7). `fidant submit` sends as soon as FORM arrives, so it holds the link only for its transfer and doesn't change. No new controller action and no new signaling message, so the parity test sees the same capabilities on both senders.
5. **No server change.** Senders take turns: one that hosts while another's transfer runs gets `already-hosted` and hosts again 5 s later (`REHOST_AFTER_MS`). The requester holds one parked join however large the group, so `parkedPerAddress` doesn't limit it.
6. **The CLI.** A group request from `fidant request` is FID-771, with the rules of points 2 and 3. Until then the CLI makes only one-to-one requests.

### Replacements

From FID-770's merge, read these points with these replacements.

| Record | Where it says                                                                                                             | Read                                                                                                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0084   | Point 1: "While it is unused, the page asks before the tab closes or reloads"                                             | The same for a one-to-one request. A group request's page asks while it collects (0108 point 3).                                                                                       |
| 0084   | Point 5, as 0107 point 11 amends it: the pin                                                                              | The same for a one-to-one request. A group request pins each sender's key only for its own pairing, and never says "Another sender connected to this request" (0108 point 3).          |
| 0084   | Point 6: the fingerprint field                                                                                            | The same for a one-to-one request. A group request has no fingerprint field.                                                                                                           |
| 0084   | Point 9: "Once the file or shared secret has arrived, the page closes its socket and never joins again"                   | The same for a one-to-one request. A group request's page parks again after each answer, and closes its socket for good at Stop, at 100 answers or when the tab closes (0108 point 3). |
| 0107   | Point 8: step 1's + offers File and Text                                                                                  | Step 1 also picks One person or A group. For a group, + offers only Text (0108 points 1 and 2).                                                                                        |
| 0107   | Point 9: "`/s/<link ID>#<key>` hosts the request as soon as its link parses, not when its user presses Submit"            | The same, and the page lets go of the link once FORM has arrived and hosts again at Submit, where it sends only if FORM is unchanged (0108 point 4).                                   |
| 0107   | Point 11: the requester's page pins the sender's key at its first ACCEPT, when its user presses Download, Show or Receive | The same for a one-to-one request. A group request accepts each text answer at its offer without a click (0108 point 2).                                                               |

## Consequences

- The leak model doesn't change and no exception is added or widened. Each answer comes from its own sender key pair, so each has its own shared bits and request secret, all class K as 0071 says. The FID-770 e2e spec watches each answer's secret with `watchKey`, and each typed label and answer with `leaks.watchText`.
- The server can count a group request's answers and see when each came: the same link ID's 6-character prefix in a `parked` and a `joined` log line per answer. Link IDs and timestamps are on 0001's "Not secret" list. FID-770 says so in `docs/how-fidant-works.md` under "Every path and its traces", in the `technical` text and in the `/how/traces` explorer's text, since this record changes no code on `main`.
- Anyone with a group request's link can answer, answer again, or fill the 100 answers with noise. A group request is for answers where that is acceptable. A requester who needs to know who answered uses one-to-one requests, one link per person (Option A), which needs no change.
- A sender who presses Submit while another sender's transfer runs waits up to 5 s after it ends. A slow transfer holds up the queue, which text-only answers keep short.
- FID-746's lunch order is a group request with a text field, or a choice field once FID-749 lands. FID-747's agent section describes both kinds.
- Follow-ups: FID-770 builds this on the page and the submit page and sets this record to Accepted. FID-771 adds group requests to `fidant request`.
