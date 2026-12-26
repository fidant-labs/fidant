# 0198: No notice of a new release on an open send page

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-283
- Features: send, hosting

## Context

A send page keeps its links only in memory and stays open until they are used. Releases go out meanwhile. FID-283 asks whether an open page should say so ("A new version is available. Reload when your current transfers are done"), and how, without a new trace. It waited for the pages to move to the CDN (0023), which they have.

### What an old page meets today

| What changed in the release                                | What happens to a send page opened before it                                                                                                                                                                                                                                                                                                                                  | How the sender learns of it                                                                                                                                                                                                                                           |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nothing the two ends share, such as text, layout or `/how` | Everything works.                                                                                                                                                                                                                                                                                                                                                             | Not at all, and it doesn't matter.                                                                                                                                                                                                                                    |
| A script the page hasn't loaded yet                        | It loads. A release uploads files and deletes none, and a script's name holds a hash of its content (`release-jobs.yml`, 0023). Only a maintainer's clean after a bad release deletes old ones (0154). Then a move to another page stays where it is while the tab holds a transfer (`pageFailed` in `App.tsx`), and hashing falls back to the page's own thread (`hash.ts`). | Not at all. No link is lost.                                                                                                                                                                                                                                          |
| The frame version (`FRAME_VERSION`)                        | No new page can take a file from it. A transfer already under way goes on.                                                                                                                                                                                                                                                                                                    | From the version marker (FID-258), when a recipient opens a link. The link's card says that it was opened on a newer version, that a new link needs a reload, and that a reload clears every link. The recipient's page says that the sender's Fidant is out of date. |
| How the ends connect, with the same frame version          | It works with less. A send page from before 0167 gives the recipient no relay of its own, and one from before 0185 takes any STUN server. A page opened before a relay was added doesn't use that relay.                                                                                                                                                                      | Not at all.                                                                                                                                                                                                                                                           |
| A signaling message                                        | A page ignores a message it can't parse (`signaling-client.ts`), so records add a message type instead of changing one (0033, 0036, 0043).                                                                                                                                                                                                                                    | Not at all.                                                                                                                                                                                                                                                           |
| The server's address, which the build puts in the page     | It couldn't reach the server. The address in `apps/web/signals.json` has not changed since the file was added on 2026-11-25.                                                                                                                                                                                                                                                  | "Lost the connection to the server".                                                                                                                                                                                                                                  |
| The CLI's floor (`/cli.json`)                              | Nothing. Only the CLI reads it, when it starts.                                                                                                                                                                                                                                                                                                                               | It doesn't apply.                                                                                                                                                                                                                                                     |

So one kind of change stops a sender, a new frame version, and that sender is told, but only once a recipient has tried. A few changes leave an old page weaker without a word, until it is reloaded.

### What an open page fetches or receives

- From the CDN, nothing on a timer. It fetches a script when the visitor moves to a page or switches language, or once for a large file. The script's address comes from the page's own build, so the answer can't name a newer release. Adding a file or a secret fetches no page, text or version ("The app's scripts").
- From the server, `hello` once per socket, then messages about its own links. `hello` says only whether the server can send mail. Its parser takes exactly those keys, so a new key would make every page opened earlier ignore it.
- The server doesn't know which pages are live. The release deploys the server only when its image inputs changed, and the pages every time.
- From the other end, the version marker, sealed with the link's key. Our server can't make one, except for a link whose key it was given: one it emails, or one someone pastes after a Slack command. If the server holds the marker back, the other end looks older, never this page. So today our server can't make a send page ask for a reload.

### How often releases happen

Counted on 2026-12-26 from the last 300 runs of `release.yml`, which go back to 2026-12-04 09:30 UTC. 253 of them succeeded, which is 252 steps from one released commit to the next.

| Steps that changed                                                                                                                                                       | Steps                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| Files the pages are built from (`apps/web`, `packages/transfer/src`, `packages/protocol/src`, the lockfile or `relays.json`, tests, Markdown and the dev panel left out) | 167                             |
| The server's image inputs, so that every page reconnects                                                                                                                 | 41                              |
| `FRAME_VERSION`                                                                                                                                                          | 2, on 2026-12-07 and 2026-12-08 |

A page opened at a random time in that period had a release that changed the pages within 8 hours in 53 % of cases, and within 24 hours in 81 %. The path list can count a change that left the built pages the same, so 167, 53 % and 81 % are upper bounds.

### What a notice could make the sender do

Reload. That ends every link on the page, also the ones already sent to people, and the browser asks first while a link is unfinished (`useLeaveWarning`). A sender with links out can only wait, and a sender whose links are all used loses nothing by keeping the page. The notice helps in one case: the page has no links, a release has changed something that matters, and the sender is about to make one.

A reload also swaps the code. The open page runs what it loaded, and no later release changes it. That cuts both ways: it keeps a fault that a release has fixed, and it is out of reach of a bad release (0154).

## Options considered

| Option                                                                           | For                                                           | Against                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. The page fetches a small version file from the CDN now and then               | Works with any host.                                          | A new trace: each open page sends its IP address at a steady pace, which shows how long it stays open.                                                                                                                                                  |
| B. As A, but only when the sender adds something or makes a link                 | Fewer requests, and at the one moment a reload costs nothing. | A worse trace: it tells the CDN when somebody sends, which today it can't see.                                                                                                                                                                          |
| C. The release tells the signaling server, which tells the open pages            | No request from the page.                                     | Ties the two releases together. As a setting of the container it would redeploy the server, and drop every socket, at up to 167 releases instead of 41. As a call to the server it needs a new endpoint and a secret. Gives our server the lever below. |
| D. The signaling server fetches the version file itself and tells the open pages | No request from the page, and the releases stay apart.        | A new message type and a new job for the server. Gives our server the lever below.                                                                                                                                                                      |
| E. Each end puts its release in the sealed version marker                        | No infrastructure sees or sends it.                           | Comes only when a recipient connects, which is when the existing check speaks. It adds only the releases where nothing is wrong.                                                                                                                        |
| F. Nothing more than the check between the two ends                              | No trace, no lever, no code.                                  | A sender learns of a new frame version only when a recipient opens a link. A page that is weaker but still works says nothing.                                                                                                                          |

**The lever.** In A to D, whoever controls the CDN or the signaling server can make open pages ask for a reload. That can end links that work, and it can move senders from the code they loaded to whatever fidant.se serves then. Our server has no such way today.

**How often it would be right.** A to E would speak of up to 167 releases, of which 2 stopped an old page. Telling only of a new frame version would cut that to 2, the same two that the existing check covers.

## Decision

Option F. An open page gets no notice of a new release, and nothing is built.

1. **Why not.** A notice would be right about 2 of up to 167 releases, and for those two the page already tells the sender. For the rest it would ask people to give up links that work, in most tabs left open for a day. It would also give our server or the CDN a say over open pages that they don't have today. The trace alone doesn't settle it: C and D have none.
2. **What makes an old page stop is the frame version.** When a release fixes something that an old page must not go on doing, its pull request raises `FRAME_VERSION`. No page or CLI of the new version then transfers with one of the old, both ends say why, and the check fails closed and rests on the link's key instead of on our server. It costs every link that is out and, as `AGENTS.md` says (Conventions, "Feature parity"), a raised floor for the CLI, so it is for a change that is worth that. Two ends that both run the old version still transfer with each other.
3. **A weaker old page is written down.** A record whose change leaves an old page weaker but working says so in its Consequences, as 0167, 0185 and 0189 do.

The same holds for the request page and for a request link's page: they keep what they hold in memory too, and use the same check.

## Consequences

- No code, text, trace or message changes, and nothing in what counts as a leak.
- After a release with a new frame version, a sender with an old page finds out when the first recipient opens a link, and that recipient has to wait for a new link. We accept that.
- A sender whose page is from before 0167 or 0185 keeps the gaps those records name until the page is reloaded, and nothing on the page says so. We accept that too, because such pages go away as their tabs close.
- Moving the signaling server to another address strands the pages opened before the move, so the old address has to go on working until they are gone.
- Look at this again if senders report links that failed because their page was old, or if new frame versions become common. FID-331, which ends the automatic promotion, makes releases fewer. That weakens the argument about how often a notice would be right, but not the one about the lever.
- If a notice is built after all, D is the place to start: it adds no request from the page and leaves the releases apart. It would speak only of a new frame version, and only on a page with no unfinished link.
