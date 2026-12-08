# 0111: Several request links for one form

- Status: Proposed
- Date: 2026-12-08
- Linear: FID-776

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
