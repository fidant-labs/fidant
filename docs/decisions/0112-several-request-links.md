# 0112: Several request links for one form

- Status: Accepted
- Date: 2026-12-08
- Linear: FID-776
- Features: request

This record amends 0084 (`0084-request-page.md`), 0107 (`0107-request-forms.md`) and 0108 (`0108-group-requests.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-776's merge. It changes nothing in what counts as a leak (see "Consequences").

## Context

- The request page, Request a file at `/request` (`/sv/be-om`), makes one request once it is mounted (0084 point 1). One request is one link ID, one key pair and one held `join` on its own `/signal` socket (0074, 0084).
- Step 1 builds the form. "Create link" locks it, and "Request another file" starts over with an empty form (0107 point 8, as 0108 and 0109 amend it). Whether one person or a group submits is picked in step 1 and locked with the form at "Create link" (0108 point 1).
- So a requester who asks three people for the same signed contract builds the same form three times, in three tabs or one after another, and keeps each tab open until its file arrives. A group link (0108) doesn't help: anyone with it may submit, it makes no claim about who did, and it takes only text.
- What the server allows, in `apps/server/src/signaling.ts`:
  - At most 8 parked joins per client address (`parkedPerAddress`, 0074 point 5). Its comment says a request page parks one and a few tabs of different requests fit. A park over the cap gets `refused` `busy`, logged as `refused` with reason `busy`.
  - The request page joins again 5 s after `busy` (`BUSY_RETRY_MS` in `apps/web/src/receive/ReceivePage.tsx`), without telling its user. A join for a link that a sender already hosts pairs without parking, so a link over the cap still pairs, up to 5 s after its sender hosts.
  - At most 32 sockets per client address (`socketsPerAddress`).
- What the server sees of a request: the link ID's first 6 characters in its `parked`, `joined` and `relay` log lines, kept 14 days, and the client address of each socket. Link IDs and timestamps are on 0001's "Not secret" list. Several tabs, each with its own request, already park several link IDs from one address.

## Options considered

### A. Keep one link per page

The requester opens one tab per person, as today.

| For               | Against                                                                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Nothing to build. | The form is built again in each tab. Each tab must stay open until its file arrives, and the requester checks them one by one. |

### B. Several links for one form, 8 in total

Step 2 gets "Add link", which makes a link for the locked form and the chosen kind under a name, such as Person 1. Each link is its own card in step 3, with its own key pair, held `join`, pin, fingerprint field and submissions. The page allows 8 links in all.

| For                                                                                                       | Against                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One form, many links, one tab. No server, protocol or CLI change. Each link keeps every rule of its kind. | A link whose file has arrived still counts, so a requester who collects from more than 8 people starts over. A link added by mistake can't be taken back. |

### C. As B, but 8 links not yet done, and a Remove button per card

As B, but the cap counts only links still waiting, and each card has a Remove button that ends its link: the card closes its socket, its server wait ends and the link stops working.

| For                                                                                                                                                           | Against                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A requester can go on adding links as files come in. A wrong link, or one given to the wrong person, can be ended at once. No server, protocol or CLI change. | The 8 places are shared by everything on the client address, so other tabs, or other people on the same network, can use them up. A link over them pairs up to 5 s late. |

### D. One socket parks several link IDs

A new held `join` that waits for any of a list of link IDs, so the page uses one socket and one parked place however many links it has.

| For                                                                   | Against                                                                                                                                                                                                                          |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No cap from `parkedPerAddress` on the number of links. Fewer sockets. | A signaling message change on the server, the page and the CLI, so a raised `MINIMUM_CLI`. The server learns for certain that the link IDs belong to one requester. Much more to build for a page that rarely needs more than 8. |

### E. Raise `parkedPerAddress`

Keep B or C and raise the cap per address.

| For                                       | Against                                                                                                          |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| More links per page with no other change. | The cap bounds how much server memory one address can hold. Raising it for one page weakens it for every client. |

## Decision

Option C. One form, many links, each its own request, with up to 8 waiting at a time and a Remove button on each card.

1. **Form, then links.** Step 1 builds the form, as 0107 and 0109 say, without the choice between One person and A group. Step 2 takes a name for the link, such as "Person 1" or "Group 1", and picks One person or A group for that link. "Add link" makes the link and adds its card to step 3. The first "Add link" locks the form, and it stays locked, even when every link is removed later. Names are unique on the page: a name already in use is refused, as the send page refuses one. A form with a file field gets no group link, and step 2 says why (0108 point 2). Step 2's Continue is on once there is a link, and moves to step 3.
2. **Each link is its own request.** Each card makes its own link ID and key pair with `createRequest`, and waits with its own held `join` on its own `/signal` socket. It keeps its own pin, fingerprint field and submissions, with every rule of its kind (0084, 0107, 0108, 0109). Nothing one card does reaches another.
3. **Remove.** Every card, waiting or done, has a Remove button, with no confirm, as on the send page. Removing a card closes its socket, so its server wait ends and its link stops working. Focus moves to the next card's Remove button, or to step 2's name field when no card is left.
4. **The cap.** The page has up to 8 links waiting at a time (`MAX_REQUEST_LINKS`, which follows `parkedPerAddress`). A link whose file or secret has arrived, a group link that has stopped or is full, and a removed link don't count. While 8 wait, "Add link" and step 2's fields are off, and a status line says that the server holds at most 8 waiting links from one network address, shared by everything on it.
5. **Starting over.** A card has no button of its own to start over. Once every link is done, the page shows one button, "Request another file", that starts over with an empty form and no links.
6. **The whole page.** The page asks before the tab closes or reloads while any link still waits or collects. Its tab icon shows the links' combined status.
7. **No server, protocol or CLI change.** The server, the frames and the signaling messages stay as they are. `fidant request` makes one link per run, and making a form from the CLI is FID-759's, so `apps/cli/src/parity.ts` gets no gap.

### Replacements

From FID-776's merge, read these points with these replacements.

| Record | Where it says                                                                                                                                                                                                  | Read                                                                                                                                                   |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0084   | Point 1: "it makes one request once it is mounted"                                                                                                                                                             | It makes one request for each link its user adds in step 2, each with its own link ID, key pair and held `join` (0112 points 1 and 2).                 |
| 0084   | Point 9: "Once the file or shared secret has arrived, the page closes its socket and never joins again", as 0108 amends it                                                                                     | The same for each link's card, which also closes its socket for good when its user removes it (0112 point 3). The page stays open for its other links. |
| 0107   | Point 8, as 0108 and 0109 amend it: "Create link" locks the form, and "Request another file" starts over with an empty form                                                                                    | The first "Add link" in step 2 locks the form. "Request another file" is one button for the page, shown once every link is done (0112 points 1 and 5). |
| 0108   | Point 1: the requester picks One person or A group, and "the choice is locked with the form at Create link"; and its replacement to 0107 point 8: "Step 1 also picks One person or A group, for every request" | Step 2 picks One person or A group for each link, at "Add link". A form with a file field gets no group link (0112 point 1).                           |

## Consequences

- One form can collect from several people, each on a link of their own, in one tab. Who submits is chosen per link, so one form can have one-person links and group links side by side.
- The server sees several link IDs parked from one client address close together, and can tell they likely belong to one requester. Several tabs already showed it that. Link IDs and timestamps are on 0001's "Not secret" list, so this is metadata, not a leak. No exception is added or widened: each link has its own key pair, shared bits and request secret, all class K as 0071 says.
- The 8 places of `parkedPerAddress` are shared by everything on the client address, such as the requester's other tabs or other people on the same network. A link over them gets `refused` `busy`, which the server logs, and its card joins again every 5 s, so it pairs up to 5 s after its sender hosts. The page's cap keeps one page from causing that on its own. Each card also holds a socket, well under `socketsPerAddress`'s 32.
- A removed link stops working at once. A sender who opens it later waits for a requester that never comes back, as for a closed tab.
- FID-776 says so in `docs/how-fidant-works.md` under "Requesting a file" and "Every path and its traces", in the `technical` text and in the `/how/traces` explorer's text, in the same pull request.
