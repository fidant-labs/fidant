# 0052: The send page tells the command when it takes another file

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-569
- Features: handoff

This record amends 0042 (`0042-single-use-handoff-token.md`) and 0047 (`0047-handoff-review-fixes.md`). Read these parts of them with the additions and replacements under Decision below:

- 0042, "The handoff": step 3 gains the drop request; in step 4, the sentence on which paths the command answers and the preflight; in step 6, its first sentence.
- 0042, "What the page fetches".
- 0042, "The leak check" and the same sentence in its second Consequence.
- 0042, its second Consequence: the sentence on where the session token is kept.
- 0047, "Refusals": the first sentence of step 5 and its bullet on a `GET /file` while the file is on its way.
- 0047, "How the handoff ends": a new end, "dropped".
- 0047, its Consequence on a file the person picks while a handoff is on its way.

0040 (`0040-hand-a-file-from-the-command-to-the-send-page.md`) is changed only through the parts of it that 0042 and 0047 already replace. 0048 (`0048-safari-cant-take-the-handoff.md`) stands: in WebKit the page never trades the token, so it never sends the drop request either.

## Context

- While a handoff from `fidant --browser <file>` is on its way, the person can pick a file on the send page, add a link or start a new send. The page then keeps their choice and drops the handed file (`takesHandoff` in `apps/web/src/lib/local-file.ts`). It aborts its fetch, and the command isn't told.
- The command then waits until `--wait` runs out (10 minutes by default) and says no browser took the file, and that Safari can't take it. Both are wrong: a browser did take the address, and it isn't Safari.
- Worse, the page's `GET /file` can reach the command after the page dropped it, for example when the browser had already sent it. The command then streams the file, ends as "handed" and exits 0 with "Handed the file to the page that asked for it", while the page keeps the other file. 0047 names this gap and leaves it to FID-569.
- The page aborts the trade (`GET /session`) and the file fetch with one signal. A person who picks a file while the trade is still on its way leaves the page without the session token, so nothing the page sends can prove to the command that it is the page that traded.
- Under 0047 the command answers every method but `GET` and the preflight's `OPTIONS` with 405 and `Allow: GET`, and its preflight allows only `GET`.

## Options considered

| Option                                                                                   | For                                                                                                                                                                                                     | Against                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tell the command nothing, as now                                                         | Nothing to build                                                                                                                                                                                        | The command waits for `--wait` and then blames the browser, or says it handed a file the page dropped.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `DELETE /file` with the session token                                                    | Reads as what it does                                                                                                                                                                                   | Observed on 2026-12-02 with Playwright 1.65.1 in Chromium and Firefox: `fetch(url, { method: "DELETE", body: "" })` reaches the command with `Content-Length: 0`, but in Chromium Playwright's `request.allHeaders()` never shows `content-length`, in the request event, the route or `requestfinished`. `requestBody` in `apps/e2e/src/recorder.ts` then marks the request `bodyMissing`, and the leak check fails. Firefox shows `content-length: 0`. This is why 0042 made `/session` a `GET`. It also needs `DELETE` in the preflight. |
| `GET /drop` with the session token (chosen)                                              | No body, so every engine records it as one with none. Only the `authorization` header, which the preflight already allows. The command's other rules (`Host`, `Origin`, 405, refusals) apply unchanged. | A `GET` that changes state. The command answers it only once and only to the session token, so that harms nothing, as for `/session`.                                                                                                                                                                                                                                                                                                                                                                                                       |
| The page confirms it took the file, and the command says "Handed" only after it hears so | Closes the window in Consequences, where the command says "Handed" while the page keeps another file                                                                                                    | Every page released before it sends no confirmation, so a newer command would wait in vain or need a fallback. The command would also wait on the page after the bytes have arrived. Not chosen.                                                                                                                                                                                                                                                                                                                                            |

In the same probes, Chromium under Playwright's `context.route` sent no `OPTIONS` preflight to the command for the `DELETE`, and Firefox did. So in Chromium the end-to-end spec can't show that a preflight passes; the command's unit tests check the preflight's answer.

## Decision

### The drop request

- When the person picks a file, adds a link or starts a new send while a handoff is on its way, the page drops it, as before, and tells the command: `GET http://127.0.0.1:<port>/drop` with `Authorization: Bearer <session token>`, `credentials: "omit"`, `cache: "no-store"` and `referrerPolicy: "no-referrer"`, with no body and no `keepalive`. It sends it at most once per handoff, does not wait for the answer, ignores a failure and shows nothing.
- The page's trade listens only to the page closing, not to a drop. A trade still on its way when the person acts can then finish, and the page sends the drop with the session token it got. If the trade fails, or answers no session token, the page sends nothing.
- The page sends no drop after it took the file, after its fetch failed, or when it closes.

### The command's answer

- `/drop` follows the rules for `/session` and `/file`: a wrong `Host` gets an empty 421, a wrong `Origin` an empty 403, a request after the handoff ended an empty 403, a method other than `GET` and `OPTIONS` an empty 405 with `Allow: GET` before any token is read, and the preflight the same 204 as on the other two paths. None of these counts as a refusal.
- A `GET /drop` with the session token, compared in constant time, ends the handoff at once: later requests get an empty 403. It cuts a `GET /file` answer still on its way, which the page then never takes as the file, and gets an empty 204 with `Access-Control-Allow-Origin` set to the configured origin, `Vary: Origin` and `Cache-Control: no-store`. The handoff ends as "dropped" once that 204 has been sent.
- A `GET /drop` without the session token, which before any trade includes one with the address token, gets an empty 403 and counts as a refusal, like a `GET /file` without it.
- A handoff that ended as "handed" stays "handed". No end replaces another.

### 0042's step 3, the addition

After the file fetch, the page may send the drop request above, with the session token, when the person acts first.

### 0042's step 4, replacing the sentence on paths and the preflight

The command answers only a request whose `Host` is `127.0.0.1:<port>`, whose path is `/session`, `/file` or `/drop` and whose `Origin` is the configured origin. The preflight (`OPTIONS`) on any of the three gets 204 with `Access-Control-Allow-Origin` set to that origin, `Access-Control-Allow-Headers: authorization`, `Access-Control-Allow-Methods: GET` and `Access-Control-Allow-Private-Network: true`.

### 0042's step 6, replacing its first sentence

Once the whole file has been sent, or the page has told the command it took another file, the command closes the server and exits.

### What the page fetches, replacing 0042's section

The page's code fetches only `/session`, `/file` and `/drop` on the port in a fragment of exactly the form above: `/session` with the token from that fragment, and `/file` and `/drop` with the session token that `/session` answered.

### The leak check, replacing 0042's sentence

`apps/e2e/tests/cli-handoff.spec.ts` checks that both tokens appear only in requests to the command, that the address token goes only to `/session`, and that the page trades once. When the person picks a file while the handoff is on its way, it checks that the page sends exactly one `GET /drop`, with the same session token as its `GET /file`, and that the command exits 1 with the line below.

### Where the session token is kept, replacing the sentence in 0042's second Consequence

The session token is 32 random bytes in the command's memory until it exits, and in the page's memory while it fetches the file and, when the person acts first, until it has sent the drop request.

### Refusals, replacing parts of 0047's step 5

- Its first sentence: only a wrong or missing token counts as a refusal: a `GET /session` without the address token, or a `GET /file` or `GET /drop` without the session token, which before any trade includes one with the address token. Each gets an empty 403.
- Its bullet on a second fetch: a `GET /file` with the session token while the file is on its way gets an empty 403: the page asked again, which is no guess. A `GET /drop` with the session token is no refusal either: it ends the handoff as "dropped".

### How the handoff ends, added to 0047's list

- "dropped": `the send page moved on without the file; stopped.` The page drops the handoff when the person picks a file, adds a link or starts a new send, so the message names none of them. The command exits 1, as after every end but "handed", and its `--wait` timer stops.

### 0047's Consequence on a file the person picks, replacing it

When the person picks a file, adds a link or starts a new send while a handoff is on its way, the page keeps their choice, drops the handed file and tells the command, which stops with the line above. The window under Consequences stays.

## Consequences

- A command whose handoff the page dropped stops within moments, with a line that says why, instead of waiting for `--wait` and blaming the browser.
- A `GET /file` that reached the command after the page dropped it no longer ends as "handed" while it is still on its way: the drop cuts it, and the handoff ends as "dropped".
- One window stays open. If the command wrote the whole file before the drop arrived, it has already said "Handed the file to the page that asked for it", exited 0 and closed its server, so the drop finds no one, fails, and the page ignores the failure. The page keeps the person's file anyway. Closing the window needs the page to confirm it took the file, the option not chosen.
- Compatibility with the command as it was before this record: it checks the path before the method and the `Origin`, so it answers `OPTIONS /drop` and `GET /drop` alike with an empty 404 that carries only `Cache-Control: no-store`. The browser's preflight then fails, the page's fetch fails and the page ignores it. Where no preflight is sent, the `GET` gets that 404. A 404 never counts as a refusal and doesn't end the handoff, so that command behaves as before: it waits for `--wait`, or says it handed the file.
- A page from before this record never sends `/drop`, so a newer command behaves with it as before too.
- In WebKit the page never trades the token (0048), so it never sends the drop request, and the WebKit test doesn't change.
- Nothing new reaches Fidant's servers: the drop request goes from the page to 127.0.0.1 on the sender's machine, with no referrer and no cookies, as 0040 says of the other two. It carries the session token, which 0042 already keeps between the page and the command, and no file data. Its answer is from the command's origin, so 0040's leak-check rule for that origin applies to it. Nothing here changes what counts as a leak (0001 and the records that amend it) or what the handoff leaves on the sender's machine, except that the page holds the session token until it sends the drop.
- `docs/how-fidant-works.md` ("Handing a file from the command", "Every path and its traces") and the `/how` and `/how/traces` texts say what changed.
