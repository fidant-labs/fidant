# 0040: Handing a file from the command to the send page

- Status: Accepted
- Date: 2026-12-01
- Linear: FID-513

This record amends 0001 (`0001-e2e-tests-and-leak-model.md`): read its "Secret classes and where each may appear" and its row "Requests outside the local stack" with "The leak checks" below.

## Context

- People who work in a terminal want to send a file by its path, as in `fidant report.pdf`, without finding it again in the browser's file picker.
- A web page can't read a file by its path. It gets a file only from the picker, a drop or a paste, or as bytes from a server it may connect to.
- Fidant encrypts in the sender's browser, and the send page is the one sender we have. The command should hand the file to that page and leave encryption, links and the transfer to it, so nothing about the transfer changes.
- The browser and the file must be on the same machine, and the command must not send the file anywhere else.

## Options considered

| Option                                                                                                            | For                                                                                                                 | Against                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The file in the URL fragment                                                                                      | No server, no change to the page's CSP. The fragment never reaches ours.                                            | An address holds about 2 MB in Chrome, and base64 makes that about 1.5 MB of file. The whole file would then sit in the browser's history, and in the process list while the browser is started with it. |
| The command opens the send page and the person picks the file                                                     | Nothing to build                                                                                                    | It doesn't do what was asked.                                                                                                                                                                            |
| A browser extension with native messaging                                                                         | No loopback server, and the extension could read the file in pieces                                                 | An extension and a native host for each browser, installed and kept up to date by each person, with access to more than one page. Much more to build and review.                                         |
| A sender in Node that speaks WebRTC itself (FID-519)                                                              | No browser at all, and it works over SSH                                                                            | A second sender to keep in step with the page's frames, keys and checks, and a WebRTC stack for Node. It is the right answer for servers, but not for a person at their own computer.                    |
| The command serves the file once on 127.0.0.1, and the send page fetches it with a token in the fragment (chosen) | Small: one HTTP route in the command and one fetch in the page. The page does everything else as for a picked file. | The page's CSP must allow loopback. The command's address with its token shows in the process list, and the browser keeps a few traces (see Consequences).                                               |

## Decision

`apps/cli` is the command `fidant <file>`. It serves that one file to the send page in the person's own browser over 127.0.0.1, and the page sends it as if it had been picked.

### The handoff

1. The command checks that the path names a readable file, then listens on `127.0.0.1` on a port the system picks, and makes a token of 32 random bytes, as unpadded base64url (43 characters).
2. It opens `<origin>/send/file#local=<port>.<token>` in the default browser (`open` on macOS, `xdg-open` on Linux, `rundll32 url.dll,FileProtocolHandler` on Windows), or with `--no-open` prints it. The origin is `https://fidant.se` unless `--origin` names another `https://` origin.
3. The send page reads `#local=<port>.<token>` only when the fragment is exactly that, takes it out of the address with `history.replaceState` before it fetches anything, and asks for the file: `GET http://127.0.0.1:<port>/file` with `Authorization: Bearer <token>`, `credentials: "omit"`, `cache: "no-store"` and `referrerPolicy: "no-referrer"`. The header needs a CORS preflight.
4. The command answers only a request whose `Host` is `127.0.0.1:<port>`, whose path is `/file`, whose `Origin` is the configured origin and, except for the preflight, whose `Authorization` carries the token, compared in constant time. The preflight (`OPTIONS`) gets 204 with `Access-Control-Allow-Origin` set to that origin, `Access-Control-Allow-Headers: authorization`, `Access-Control-Allow-Methods: GET` and `Access-Control-Allow-Private-Network: true`. The `GET` gets 200 with the file as `application/octet-stream`, its size in `Content-Length` and its name, percent-encoded, in `X-Fidant-Name`, which `Access-Control-Expose-Headers` lets the page read. Every answer has `Cache-Control: no-store`.
5. Anything else gets an empty 421 (wrong `Host`), 404 (wrong path) or 403 (wrong origin, token or method, or the file already handed over), and counts as a refusal. After 5 refusals the command stops serving and exits with an error. A preflight that passes the checks above never counts.
6. Once the whole file has been sent, the command closes the server and exits. If the page goes away mid-way, the same token may ask again. If no page takes the file within 10 minutes (`--wait`), the command exits.
7. The page treats the answer as the chosen file: a `File` with the sent name and no type, checked like a picked file's name. If the fetch fails or is refused, it says so and offers the picker.

### Why each check is there

| Who                                                               | What stops them                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Other machines                                                    | The command listens on 127.0.0.1 only.                                                                                                                                                                                                                                                                                                                                            |
| Other web pages in the same browser                               | They don't have the token, which is only in the fragment of the address the command opened. Without `Access-Control-Allow-Origin` for their origin, the browser doesn't let them read an answer, and the command refuses a request with their `Origin` anyway.                                                                                                                    |
| A page that makes its own name point at 127.0.0.1 (DNS rebinding) | Its requests carry its own name in `Host`, which the command refuses. The page would also need the token.                                                                                                                                                                                                                                                                         |
| Guessing the token                                                | 256 bits, and the command stops after 5 refusals.                                                                                                                                                                                                                                                                                                                                 |
| Other users on the same machine                                   | They can reach 127.0.0.1, and they can read the address with its token in the process list while `open`, `xdg-open` or a browser started by it has the address in its arguments. On Linux, a browser that `xdg-open` started can keep it there until it quits. With the token, they can take the file before the page does. Accepted for now: FID-525 makes the token single use. |
| Processes of the same user                                        | Nothing new: they can read the file itself.                                                                                                                                                                                                                                                                                                                                       |

### The CSP

- The page may connect to its own origin and to `http://127.0.0.1:*`: the server's `Content-Security-Policy` gets `connect-src 'self' http://127.0.0.1:*`, and the edge function's `connect-src 'self' wss://sto.signal.fidant.se http://127.0.0.1:*`. A CSP source can't name a port that is only known when the command starts.
- That lets Fidant's pages reach any port on the visitor's own loopback, not only the command's. The CSP doesn't decide what the page fetches there; the page's code does, and it fetches only `/file` on the port in a fragment of exactly the form above, with the token from that fragment. A page that ran other code could reach those ports with or without this source, because it could also just send the file to us: the CSP was never a limit on what our own code does, only on what injected code could do. Injected code could now also reach loopback services that answer cross-origin requests.
- `127.0.0.1` only, not `localhost`, which a system can resolve elsewhere, and `http:` only, since browsers count `http://127.0.0.1` as a secure context and don't block it as mixed content.

### The leak checks

- Traffic between the send page and the command stays on the sender's machine, between the file and the sender's own browser. It is not a leak to infrastructure.
- A test may let its browsers reach the command's `http://127.0.0.1:<port>` origin (the `loopback` fixture in `apps/e2e/src/fixtures.ts`). Such a request is not one outside the local stack and doesn't fail the test.
- A response from that origin brings the file's name and size into the browser in its headers. Like a response body, which the recorder never records, that is data coming into the browser, so its record is marked `local` and the scan skips its headers. Its URL, and every request to that origin, are still scanned, and every other response's headers too.
- `apps/e2e/tests/cli-handoff.spec.ts` runs the command with `--no-open`, opens the address it prints, sends the file to a second browser and checks the bytes, with the usual leak checks on both browsers and the server log. It also checks that the token appears only in requests to the command.

## Consequences

- Nothing new reaches Fidant's servers. The fragment is never sent, the fetch carries no referrer and no cookies, and the file then goes as any picked file does.
- New traces, all on the sender's machine:
  - The shell's history keeps the command line with the file's path, as for any command.
  - The process list shows the address with its token while `open`, `xdg-open` or a browser it started has it in its arguments (above).
  - The browser's history probably keeps the address it opened, token included, although the page takes it out of the address bar at once. The token is dead once the file is handed over, the command exits, or 10 minutes pass.
  - Chrome's Local Network Access can ask whether fidant.se may reach services on this device, and keeps the answer as a permission for the site until it is reset in the browser's settings. Not verified against fidant.se (FID-520). Against `https://localhost` in the tests, both ends are loopback, and Chrome doesn't ask.
  - The page reads the whole answer into memory as one `Blob`. A browser can keep a large `Blob` on disk in its profile: Chrome writes blobs that don't fit its in-memory limit to a folder in the profile. So a large file can have a full plaintext copy there until the page drops it or the browser restarts. Not measured. FID-524 reads it in pieces instead.
  - The command itself holds the file's path, name and the token in memory until it exits. It writes nothing to disk and logs nothing but what it prints.
- Limits:
  - The browser and the file must be on the same machine. Over SSH, the remote machine's 127.0.0.1 is not the browser's. FID-519 is for that.
  - The command runs from a checkout of this repository, as `node apps/cli/src/main.ts <file>`. Nothing publishes it yet.
  - How Chrome, Firefox and Safari behave against `https://fidant.se`, with Local Network Access, Firefox's and Safari's own rules for loopback, and private windows, is not verified. FID-520 checks them. The end-to-end spec runs only against `https://localhost`.
  - The whole file passes through the page's memory before the send starts, so the largest file is what the browser can hold (FID-524).
- `docs/how-fidant-works.md` describes the handoff under "Handing a file from the command" and its traces under "Every path and its traces", and the `/how` pages and the `/how/traces` explorer tell readers.
