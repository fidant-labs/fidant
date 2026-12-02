# 0047: Handoff fixes from the review, and the planted file

- Status: Accepted
- Date: 2026-12-01
- Linear: FID-549

This record amends 0040 (`0040-hand-a-file-from-the-command-to-the-send-page.md`) and 0042 (`0042-single-use-handoff-token.md`). Read these parts of them with the replacements under Decision below:

- 0040, step 1 under "The handoff": the command's checks before it listens are added to it.
- 0040, "Why each check is there": a new row, "Another user who plants a file".
- 0040, "The CSP": its first bullet, on which answers carry the loopback source.
- 0042, "The handoff": in step 4, the sentence on the `GET /file` answer; step 5 in full; and in step 6, the sentence on a download that breaks off.

## Context

- The review of FID-513 (PR 298) found a set of minor faults in the handoff. Each is small, but several make 0040 or 0042 untrue as written.
- The CSP let every page of the site, and every answer, reach any port on the visitor's loopback. Only the send page needs it.
- Every wrong request counted toward the 5 refusals. Another web page, or a program on the computer, could send 5 stray requests and stop the handoff before the person's page took the file.
- The command measured the file's size when it started, then streamed whatever the path held when the page asked. A file that changed in between reached the page cut short or with bytes that didn't match `Content-Length`.
- An unreadable file, a port the command couldn't listen on and a read error during the download ended with a stack trace or no reason. A file name the page refuses was still handed over, and the command said it had handed it. `--wait 0.001` ended the command before the page could load.
- The review also named a risk that neither record covers: another user of the same computer can plant a file in the person's send page.

## Options considered

Most of this record fixes faults, with one way to fix each. Two choices were open:

| Question                                    | Chosen                                                                                       | Not chosen                                                                                                                                                              |
| ------------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What counts toward the 5 refusals           | Only a wrong or missing token, the one thing a request can guess                             | Every wrong request, as before: a stray request could stop the handoff. No limit: a token guesser would get unlimited tries.                                            |
| A file that changes while it is handed over | Read from the handle opened at the start, hold back the last piece, check, and cut on change | Read the whole file into memory first: memory grows with the file. Copy it to a temporary file: a plaintext copy on disk, which 0040 promises the command doesn't make. |
| The planted file                            | Accept it until FID-570 decides                                                              | A confirmation on the page, or a proof that the listener is the person's own. Both need a decision on what the page can trust, which FID-570 makes.                     |

## Decision

### The CSP, replacing 0040's first bullet

- Only the answer that serves the page `/send/file`, the page the command opens, or its Swedish twin `/sv/skicka/fil`, adds `http://127.0.0.1:*` to `connect-src`. Its percent-encoded forms, such as `/send/fil%65`, and `HEAD` get it too. Every other answer has no `http://127.0.0.1:*`: the other pages, `/send`, `/r/*`, files, redirects, errors and the edge function's own answers. Its `connect-src` is `'self'` (the server) or `'self' wss://sto.signal.fidant.se` (the edge function), and the send page's other addresses (`/send`, `/send/secret` and their Swedish twins) add `https://hooks.slack.com` (0032). On the two send-a-file pages the loopback source comes after `https://hooks.slack.com`. The Swedish page gets it because `apps/web/src/prepaint.js` runs in the page's head and sends a Swedish browser (a saved language of Swedish, or a Swedish browser language with none saved) on to `/sv/skicka/fil` with the query and the fragment, a full page load, so the command's address ends up there; without the source a Swedish browser could not take the handoff. `HANDOFF_PAGES` in `@fidant/protocol` lists both, and a test checks that the Swedish one is the web app's address for `/send/file`. A CSP source still can't name a port that is only known when the command starts.
- The server adds the source only to its 200 answer for the page, and never sends a 304. The edge function adds it to the page's answer whatever its status, since a 304 refreshes the headers of the cached 200. The viewer request function marks the request as the send page with `x-fidant-page: send`, as it does for its other kinds. A visitor who sends that header themselves can only change their own answer.
- A CSP belongs to the document the browser loaded. The site is a single-page app, so a send-a-file document keeps the source after the app moves to another page without loading a new document, and a send-a-file page reached that way from another page has none. The handoff then works only on a full load of one of the two pages, which is how the command opens it (and how a Swedish browser is redirected).
- The rest of 0040's "The CSP" stands: the source still lets code on that page reach any loopback port, and what it fetches there is up to the page's code.

### The command's checks, added to 0040's step 1

Before it listens, the command opens the file once, measures its size and modification time from that open file, and refuses a file the page would refuse. It checks the file's name with the page's own check, `fileProblem` in `packages/transfer/src/frames.ts`, with no type, as the page gives a handed file. It says why, without printing the name, which can hold characters a terminal shouldn't print. An unreadable file ends at once with `fidant: cannot read <path>: <reason>`, in every mode of the command. A port it can't listen on ends with `fidant: could not listen on 127.0.0.1: <code>`. Neither prints a stack trace or an address.

### The answer to `GET /file`, replacing the sentence in 0042's step 4

A `GET /file` that carries the session token, compared in constant time, gets 200 with `application/octet-stream`, the size measured at the start in `Content-Length` and its name, percent-encoded, in `X-Fidant-Name`, which `Access-Control-Expose-Headers` lets the page read. The body is read in pieces from the file opened at the start. The command holds back the last piece until it has read exactly that many bytes and a fresh look at the open file shows the same size and modification time. Otherwise it cuts the answer short after the 200's headers, so the page never takes it as the file, and the handoff ends as "changed". A rewrite that keeps both the size and the modification time is not seen. The address token never gets `/file`. Every answer has `Cache-Control: no-store`.

### Refusals, replacing 0042's step 5

5. Only a wrong or missing token counts as a refusal: a `GET /session` without the address token, or a `GET /file` without the session token, which before any trade includes one with the address token. Each gets an empty 403. After 5 refusals the command stops serving and exits with an error. Nothing else counts, so a stray request from another page or program can't stop the handoff:
   - a wrong `Host` gets an empty 421, a wrong path an empty 404 and a wrong `Origin` an empty 403;
   - a method other than `GET` and the preflight's `OPTIONS` gets an empty 405 with `Allow: GET`, before any token is read, so it never trades the address token or uses it up;
   - a preflight never counts, also from a wrong origin, which gets 403;
   - a request after the handoff ended gets an empty 403;
   - a `GET /file` with the session token while the file is on its way gets an empty 403: the page asked again, which is no guess.

   A second `GET /session` with the address token still gets an empty 403 and ends the handoff at once as "reused", not as a refusal, as 0042 says, with its error that the address was used twice.

### A download that breaks off, replacing the sentence in 0042's step 6

If a download breaks off, the session token may ask again, and gets the file from the start. Today's page doesn't ask again, and offers the picker instead.

### How the handoff ends

The command exits 0 only after "handed". It exits 1, with one line on stderr and no stack trace, after:

- "refused": `too many wrong or missing tokens; stopped.`
- "reused": the address was used twice (0042).
- "changed": `the file changed while it was being handed over; stopped.`
- "failed" while reading the file: `could not read <path> while handing it over: <code>; stopped.` The answer is cut short as for "changed".
- "failed" in its server after it listened: `the handoff's server on 127.0.0.1 failed: <code>; stopped.`
- no page in time (`--wait`). `--wait` takes at least 1 second and at most 35791 minutes, for `fidant <file>` too, since a shorter wait ends the command before anyone can use the address or link.

### Another user who plants a file, a new row under 0040's "Why each check is there"

| Who                            | What stops them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Another user who plants a file | Nothing yet. Another user of the same computer can run a listener of their own on 127.0.0.1 that answers `/session` and `/file` as the command does, and get the person to open `https://fidant.se/send/file#local=<their port>.<their token>`, for example as a link. The person's page then shows "File chosen" with that user's file name and bytes, and sends them if the person goes on. The single-use token of 0042 doesn't stop it, since that user made the token. Accepted until FID-570 decides how the page can tell the person's own command from another listener. |

## Consequences

- Only the two send-a-file pages can reach loopback, so code injected into any other page that is loaded as its own document can't. A handoff address opened in a tab that came to a send-a-file page from another page without a full load gets no file, and the page says so and offers the picker.
- A stray request no longer stops a handoff. A token guesser still gets 5 tries at 256 bits.
- The page never takes a file that changed while the command handed it over: it gets a cut answer and says it couldn't get the file. A rewrite that keeps size and modification time still goes through. A file that is only appended to, such as a log, ends the handoff as "changed".
- The command now says why it stopped in every case, and never says it handed a file the page refuses by name.
- Other users of the same computer can plant a file in the person's send page, as the row above says. `docs/how-fidant-works.md` ("Handing a file from the command", "What Fidant doesn't protect against") and the `/how` text say so. FID-570 decides what to do about it.
- When the person picks a file while a handoff is on its way, the page keeps the picked file and drops the handed one, but the command isn't told and still says it handed the file. FID-569 tells the command.
- `fidant <file>`, which sends over WebRTC itself, doesn't yet check the file's name with `fileProblem` before it makes links. FID-572 adds that.
- Nothing here changes what counts as a leak (0001 and the records that amend it), what reaches Fidant's servers or what the handoff leaves on the sender's machine.
- `docs/how-fidant-works.md` describes these changes, and the `/how` pages tell readers.
