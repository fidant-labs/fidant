# 0042: The handoff token in the address works once

- Status: Accepted
- Date: 2026-12-01
- Linear: FID-525
- Features: handoff

This record amends 0040 (`0040-hand-a-file-from-the-command-to-the-send-page.md`). Read these parts of 0040 with the replacements under Decision below: its steps 3 to 6 under "The handoff", its row "Other users on the same machine" under "Why each check is there", what the page fetches under "The CSP", the check of the token under "The leak checks", and its traces of the command's memory and of the browser's history under Consequences.

## Context

- `fidant --browser <file>` opens `<origin>/send/file#local=<port>.<token>`. While `open`, `xdg-open` or a browser that `xdg-open` started has that address in its arguments, other users of the same machine can read it in the process list. On Linux such a browser can keep it there until it quits.
- Under 0040 the token stays valid until the file is handed over in full, the command exits or 10 minutes pass. Whoever reads it in that time can take the file, and the browser's history keeps a token that may still work.
- FID-514 and FID-515 need a channel between the page and the command that lasts longer than one fetch. A token in an address is a poor key for that channel.

## Options considered

| Option                                                                                                 | For                                                                                                                                                                                                     | Against                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep 0040 as it is                                                                                     | Nothing to build                                                                                                                                                                                        | The token in the address works for up to 10 minutes, and FID-514 and FID-515 would key their channel with it.                                   |
| The first `GET /file` spends the token                                                                 | One request, as now                                                                                                                                                                                     | A page that goes away mid-way can't ask again, and it gives FID-514 and FID-515 no token of their own.                                          |
| The page's first request trades the token for a session token, which every later request uses (chosen) | The token in the address dies as the page loads. The session token never goes in an address, and a later request can use it again: today the `/file` request, and the channel FID-514 and FID-515 need. | One more request. Whoever reads the address before the page loads can still trade it first; a second use then stops the command (Consequences). |

## Decision

### The handoff, replacing 0040's steps 3 to 6

3. The send page reads `#local=<port>.<token>` only when the fragment is exactly that and takes it out of the address with `history.replaceState` before it asks for anything. It then trades the token: `GET http://127.0.0.1:<port>/session` with `Authorization: Bearer <token>`. The answer's body is the session token, 32 random bytes as unpadded base64url (43 characters), which the page checks has that form. Then it asks for the file: `GET http://127.0.0.1:<port>/file` with `Authorization: Bearer <session token>`. Both requests go with `credentials: "omit"`, `cache: "no-store"` and `referrerPolicy: "no-referrer"`, and the header needs a CORS preflight.
4. The command answers only a request whose `Host` is `127.0.0.1:<port>`, whose path is `/session` or `/file` and whose `Origin` is the configured origin. The preflight (`OPTIONS`) on either path gets 204 with `Access-Control-Allow-Origin` set to that origin, `Access-Control-Allow-Headers: authorization`, `Access-Control-Allow-Methods: GET` and `Access-Control-Allow-Private-Network: true`. The first `GET /session` that carries the address token, compared in constant time, gets 200 with the session token as `text/plain`. A `GET /file` that carries the session token, compared in constant time, gets 200 with the file as `application/octet-stream`, its size in `Content-Length` and its name, percent-encoded, in `X-Fidant-Name`, which `Access-Control-Expose-Headers` lets the page read. The address token never gets `/file`. Every answer has `Cache-Control: no-store`.
5. Anything else gets an empty 421 (wrong `Host`), 404 (wrong path) or 403 (wrong origin, token or method, or the file already handed over), and counts as a refusal. After 5 refusals the command stops serving and exits with an error. A preflight that passes the checks above never counts. A second `GET /session` with the address token gets an empty 403 too, and ends the handoff at once, also while a download is under way: the command closes the server, which cuts that download, and exits with an error that says the address was used twice, so someone else may have read it and taken the file. The page trades once each time it loads the address, so a second use most likely means someone else used the token. It can also be the person's own page, when they open the address again from the browser's history, or the browser restores the tab, while the command still runs. The command can't tell the two apart, so it stops either way, and its error says only that someone else may have taken the file.
6. Once the whole file has been sent, the command closes the server and exits. If a download breaks off, the session token may ask again; today's page doesn't, and offers the picker instead. If no page takes the file within 10 minutes (`--wait`), the command exits.

0040's steps 1, 2 and 7 stand.

### Other users on the same machine, replacing 0040's row

They can reach 127.0.0.1, and they can read the address with its token in the process list while `open`, `xdg-open` or a browser started by it has the address in its arguments. On Linux, a browser that `xdg-open` started can keep it there until it quits. Until the page has traded the token, they can trade it first and take the file. The person's page then gets no file and says so, and its trade stops the command if it still runs. If they took the whole file before, the command has already exited, and the page can't reach it. Once the page has traded the token, the address is worth nothing to them. They never see the session token, which goes in no address and no argument.

### What the page fetches, replacing the sentence on it under 0040's "The CSP"

The page's code fetches only `/session` and `/file` on the port in a fragment of exactly the form above: `/session` with the token from that fragment, and `/file` with the session token that `/session` answered.

### The leak check, replacing 0040's sentence on the token

`apps/e2e/tests/cli-handoff.spec.ts` checks that both tokens appear only in requests to the command, that the address token goes only to `/session`, and that the page trades once.

### The command's memory, replacing 0040's trace

The command holds the file's path, its name, the address token and the session token in memory until it exits. It writes nothing to disk and logs nothing but what it prints.

### The browser's history, replacing 0040's trace

The browser's history probably keeps the address it opened, token included, although the page takes it out of the address bar at once. The token is dead once the page has traded it, the command exits, or 10 minutes pass.

## Consequences

- The window in which another user can take the file shrinks from "until the file is handed over" to "until the page loads", and a theft that the page's own trade catches stops the command with an error the person sees. A thief who traded and fetched the whole file before the page loaded still gets it: the token in the address is then known to two parties, and nothing the command does can tell which one is the person's page. Closing that gap needs a way to start the browser that keeps the token out of every process's arguments, which this record doesn't choose.
- The session token is new: 32 random bytes in the command's memory until it exits, and in the page's memory while it fetches the file. It never goes in an address, the process list, a log or storage. Traffic between the page and the command stays on the sender's machine, as 0040 says. The response that carries the session token is from the command's origin, so 0040's leak-check rule for that origin applies: its record is marked `local`, the scan skips its headers, and the recorder never records a response body. `apps/e2e/tests/cli-handoff.spec.ts` checks that both tokens appear only in requests to the command, that the address token goes only to `/session`, and that the page trades once.
- The trade is a `GET`, not a `POST`: a `POST` with no body carries no `Content-Length` in Chromium, so the e2e recorder can't tell it has no body and flags it as a body hidden from the leak scan. The command answers `/session` only once with a token, so a `GET` changes nothing about who can trade.
- When a thief traded the token and fetched the whole file before the page loaded, the command can't tell the thief's fetch from the page's, so it ends as handed over. It says it handed the file to the page that asked for it, and that if the browser doesn't show it, someone else on the computer may have taken it.
- A command and a page from either side of this record refuse each other: an older command answers `/session` with 404, and a newer command refuses `/file` with the address token. Either way the page says it couldn't get the file. The command runs from a checkout, so whoever sees this pulls and runs a current one.
- FID-514 and FID-515 can key their channel between page and command with the session token.
- `docs/how-fidant-works.md` ("Handing a file from the command", "Every path and its traces") and the `/how` and `/how/traces` texts say what changed.
