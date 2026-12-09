# 0105: Request and submit

- Status: Accepted
- Date: 2026-12-07
- Linear: FID-677
- Features: request, cli

This record amends 0063 (`0063-send-from-ci.md`), 0071 (`0071-request-links-in-the-leak-model.md`), 0074 (`0074-held-join-for-request-pages.md`), 0084 (`0084-request-page.md`) and 0104 (`0104-cli-subcommands.md`): read their names, paths and commands with the replacements under "Decision", from FID-677's merge. It changes nothing in what counts as a leak (see "Consequences").

## Context

- 0063 chose request links: the recipient's page makes a link ID and an ECDH P-256 key pair, shows `https://fidant.se/a/<link ID>#<public key>`, and waits, and a sender, such as a CI job, sends a file or a shared secret to it. 0071 put the link's values in the leak model, 0074 gave the server the held `join` the page waits with, and 0084 built the page, "Ask for a file", at `/a` (`/sv/a` in Swedish).
- A request link opened in a browser showed the 404 page. 0084 left what `/a/<link ID>` shows to FID-677. Someone who got a request link in a chat and opened it, as they open a receive link, saw "Page not found", although the link was fine. To submit from a browser, they had to open the send page and paste the link into its "Answer a request link" field, in step 2.
- The names were mixed. The page was "Ask for a file", the sender "answered" a request, and the CLI did it with `fidant answer <request link> <file>`, while the relay prompt is already an "ask" (0036, 0069: the send page and the CLI's menu ask the sender to allow our relay) and WebRTC has an SDP "answer". The menu had no entry for the page at all.
- The CLI had two forms of each mode: `fidant answer <link>` and the older `fidant --answer <link>`, and `fidant browser` and the older `fidant --browser`. 0104 kept the old forms until the floor (0055) reached the first release with commands, which 0.5.0 is, and FID-742 tracks their removal.
- The version is below 1.0, and changing what users type is acceptable before then. No request outlives its tab: the page keeps the request in memory only (0084).

## Options considered

### The words

The send flow is Send, at `/send`, and its link, `/r/<link ID>`, is opened by someone who receives. The request flow needs a verb for the page that makes the link and one for the person who opens it.

| Option                                                                                | For                                                                   | Against                                                                                                    |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| A. Send and Request, the responder just sends (`fidant send --request <link> <file>`) | No new verb; the responder does send a file                           | "Send" then means two things, and a request link's page would say "Send" beside the send page's own "Send" |
| B. Request and Reply                                                                  | A familiar pair                                                       | Request, receive, reply: too many words with R; `/r/` is taken by receive links                            |
| C. Request and Deliver (`/d/`)                                                        | Says that the file arrives somewhere                                  | "Deliver" is what the transfer does in both flows (the CLI says "delivered" when a checksum matches)       |
| D. Request and Submit (`/s/`)                                                         | Says what the person who opens the link does; a word forms and CI use | One more verb                                                                                              |
| E. Ask and Answer, as now                                                             | No change                                                             | Clashes with the relay ask (0036, 0069) and the SDP answer; "answer" doesn't say that a file goes out      |

### The request link's path

| Option               | For                                                                                            | Against                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Keep `/a/<link ID>`  | No change to links or the CLI's parsing                                                        | Names the word the page drops                                                   |
| `/q/<link ID>`       | One character, "query"                                                                         | Says nothing to the person who opens it                                         |
| `/request/<link ID>` | Plain                                                                                          | Long in a chat or a CI variable; says what the other person did, not what to do |
| `/s/<link ID>`       | One character, says what the person who opens it does (submit), and pairs with `/r/` (receive) | Changes every request link and the CLI's parsing                                |

## Decision

Option D, Request and Submit, with request links at `/s/<link ID>#<public key>`.

| Mode    | The page that starts it                     | The link        | Who opens the link                    |
| ------- | ------------------------------------------- | --------------- | ------------------------------------- |
| Send    | Send, at `/send` (`/sv/skicka`)             | `/r/<id>#<key>` | receives the file or secret           |
| Request | Request a file, at `/request` (`/sv/be-om`) | `/s/<id>#<key>` | submits a file or secret (skickar in) |

- **The words.** The page is "Request a file" ("Be om en fil"), and the menu calls it Request ("Be om"). The person who opens a request link submits ("Skicka in"): "Submit a file" or "Submit a secret" on its page, "Submit" on its button, and "Submit to a request link" ("Skicka in till en förfrågningslänk") on the send page's field. "Request link" ("förfrågningslänk") stays. The requester's page says "Request another file" and "Another sender connected to this request". No user-facing text about requests says "answer" any more. The relay prompt keeps its "ask", and code names that belong to it or to WebRTC's SDP answer stay.
- **The request link.** `createRequest` makes `${origin}/s/<link ID>#<public key>`, and `parseRequestLink` takes only that form. The fragment is unchanged: the page's public key.
- **The paths.** The page moves to `/request` and `/sv/be-om`; `/request/` redirects to `/request` as every page's trailing slash does. `/a`, `/sv/a` and every path under `/a/` are removed with no redirect, and get the 404 page.
- **The request link's page.** `/s/<link ID>` is the send page in a submit mode (`SendPage.tsx` with `request`), not a new page and not a new sender controller, so the parity rule in `AGENTS.md` and `apps/cli/src/parity.test.ts` holds as it is. The CDN's edge function and the local server answer a path under `/s/` as they answer one under `/r/`: one of two shells, `index.submit.en.html` or `index.submit.sv.html`, picked by `Accept-Language`, with `Vary: Accept-Language` and `X-Robots-Tag: noindex`. The page parses its own address. A link that doesn't parse says "This link is broken" and opens no signaling socket. Otherwise step 1 takes the file or secret and the sender's name, and Submit hosts the request as the send page's field does; step 2 is the request's card with its key fingerprint. It has no recipients, link kinds, relay box, or copy, share or post controls, since the request has one recipient and its link already exists.
- **The CLI.** The commands are `send`, `submit` and `browser`. `fidant submit <request link> <file>`, or `--secret`, does what `fidant answer` did, with the same rules (0063, 0104). `fidant answer`, `--answer` and `--browser` without a command are removed with no aliases, which closes FID-742: `--answer` and `--browser` are unknown options, and `answer` is no command. The CLI goes to 0.6.0, and `MINIMUM_CLI` to 0.6.0, because older CLIs make and parse `/a/` links and use the removed forms.
- **The header menu.** Send · Request · How it works · Privacy. On phones its links are 15 px text with 44 px targets, and below 26rem Privacy is only in the footer, so the menu fits the smallest supported width, 320 px.

### Replacements

| Record | Where it says                                                                           | Read                                                                                                            |
| ------ | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 0063   | `https://fidant.se/a/<linkId>#<key>`, and `fidant --answer`                             | `https://fidant.se/s/<linkId>#<key>`, and `fidant submit`                                                       |
| 0071   | `${origin}/a/<linkId>#<public key>`, and `fidant --answer`                              | `${origin}/s/<linkId>#<public key>`, and `fidant submit`                                                        |
| 0074   | the request page                                                                        | the Request a file page, at `/request`                                                                          |
| 0084   | "Ask for a file" at `/a` and `/sv/a`, `/a/` redirecting, `apps/web/src/ask/AskPage.tsx` | "Request a file" at `/request` and `/sv/be-om`, `/request/` redirecting, `apps/web/src/request/RequestPage.tsx` |
| 0084   | "Ask for another file"                                                                  | "Request another file"                                                                                          |
| 0084   | FID-677 decides what `/a/<link ID>` shows                                               | `/s/<link ID>` is the send page in a submit mode, as above                                                      |
| 0104   | the commands `send`, `answer` and `browser`; the old forms keep working until FID-742   | the commands `send`, `submit` and `browser`; the old forms and `answer` are gone                                |

## Consequences

- A request tab opened before the deploy keeps showing an `/a/` link, and nobody can submit to it from a browser or from CLI 0.6.0, which refuse that form. A request lives only in its tab (0084), so nothing stored breaks: the requester makes a new request.
- A released CLI below 0.6.0 is told to upgrade by the floor (0055). Until it is, it can't submit to an `/s/` link.
- The CDN sees the link ID in the path of `/s/<link ID>`, as it sees it on `/r/<link ID>`, and the CloudFront reports of each day's most requested URLs can list it. Before this record a request link opened in a browser showed the 404 page, which the CDN saw too.
- The browser's history probably keeps a request link opened on its page, with the requester's public key; no test here checks it. The link holds no secret.
- No leak class changes. The values the `/s/` page shows, sends or leaves in history are the link ID and the requester's public key, which 0001 and 0071 put on the "Not secret" list, and the key fingerprint, which 0071 makes not secret too. The page's private key, its shared bits and the derived secret stay in page memory, as they do on the send page's field, and are class K as 0071 says. No invariant exception is added or widened.
- `docs/how-fidant-works.md`'s "Requesting a file" (before: "Asking for a file") describes the page and the link's page, and its trace tables list the `/s/` page.
- FID-741's `fidant request`, a request link made by the CLI, sits beside `fidant submit`.
