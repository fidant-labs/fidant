# 0105: Request and submit

- Status: Proposed
- Date: 2026-12-07
- Linear: FID-677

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
