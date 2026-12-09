# 0049: Recording the command's signaling and output in the leak checks

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-566
- Features: cli, leaks

This record amends 0041 (`0041-send-from-the-command-line.md`), 0001 (`0001-e2e-tests-and-leak-model.md`) and 0046 (`0046-command-signaling-name-and-type.md`). Read 0041's "The leak checks" with the replacements under "Replacements to 0041" below, the row "Signaling frames" in 0001's "Observation points" with the replacement under "Replacements to 0001", and the last sentence of 0046's "Checks" bullet with the replacement under "Replacement to 0046". Read 0001 with the records that amend it: 0002, 0003, 0004, 0012, 0027, 0030, 0032, 0037, 0040, 0041, 0043 and this one. Read 0041 with this one.

## Context

- 0041 left an accepted gap: the `fidant` command's own signaling frames that the server consumes and doesn't relay (`host` with `turnLinks`, `refuse`, `path`) reached no recorded observation point and got no protocol shape check. A regression that put the file name, its size, the link's secret or a derived key into one of them would pass `apps/e2e/tests/cli-send.spec.ts`. Only the server's stdout allowlist would see a trace, and only of what the server logs.
- The spec checked the command's output only for the link once on stdout and the link's secret absent from stderr. 0041's rule that no content or key may appear in the command's status lines was not scanned in full.
- 0001's row "Signaling frames" names a recording proxy in front of the app server as the preferred way to record a socket's handshake, and a shape check against `@fidant/protocol`. Neither existed: Playwright's listener records a page's frames, and no shape check ran on any actor.
- The command takes any `https:` origin with `--origin`. Its reach check is `HEAD /` at that origin, it asks that origin for `/signals.json` and, on a 404, opens `wss://<origin's host>/signal`, and it builds its link on that origin. Node trusts extra certificates through `NODE_EXTRA_CA_CERTS`.

## Options considered

### Where to record the command's socket

| Option                                           | For                                                                                                                                                           | Against                                                                                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A recording proxy in front of the stack (chosen) | No change to the command or the server. It records what went over the wire, handshake included, as the same records a page's recorder writes. 0001 allows it. | A second TLS hop with its own throwaway certificate. The link names the proxy, so the recipient's copy must be moved onto the stack's origin. One more piece of test code, and `ws` in `apps/e2e`. |
| A hook in the command that logs its frames       | Small.                                                                                                                                                        | Test code in the shipped command, which 0001's "Key capture" rules out for the page ("No test endpoint, no build flag, no debug global"). It logs what the code meant to send, not what went out.  |
| The server's logs alone, as before               | Nothing to build.                                                                                                                                             | The server logs only allowlisted fields. A frame it consumes and drops is never seen, which is the gap.                                                                                            |

### Where the command's stdout and stderr go

| Option                                                         | For                                                                                            | Against                                                                                                                                                        |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Write them to `observations/`, redacted, for the sweep         | The run-level sweep scans them against every test's secrets.                                   | stdout holds a live link with its secret, which would sit on disk until redacted, and the allowed copy has to be masked before any scan that knows the secret. |
| Keep them in memory and scan them in the test's check (chosen) | No link or key written anywhere. The one allowed copy is masked before the scan, nowhere else. | The sweep never sees them, so they are searched only for the test's own secrets.                                                                               |

## Decision

### The recording proxy

- `apps/e2e/src/stack/recording-proxy.ts` serves HTTPS on 127.0.0.1 with a throwaway EC P-256 certificate that it makes with `openssl` (names `IP:127.0.0.1` and `DNS:localhost`, valid one day) and removes when it closes.
- It forwards plain HTTP requests, the command's reach check among them, and WebSocket upgrades to the stack server, whose certificate it checks against `FIDANT_E2E_SERVER_CERT`. It finishes the client's upgrade only once the upstream socket is open, and an upstream that refuses the upgrade gets its status passed back to the client, with nothing left open. It passes frames on in order both ways, binary as binary, and close codes both ways.
- It adds the records a page's recorder writes to the actor's log: `request` and `response` for each plain request and for the upgrade (with its headers), `websocket-open`, `frame-sent` for each frame from the command, `frame-received` for each frame to it, and `websocket-close`. A `websocket-close` record holds no close code or reason, and `ws` answers pings on each side of the proxy, so ping and pong payloads are neither recorded nor passed on.
- The fixture `recordingProxy(name, { sends })` in `apps/e2e/src/fixtures.ts` starts one proxy per call, in front of the stack's `baseURL`, and returns its origin and the path of its certificate. Its records are the actor `name`: written as `observations/<test>/<name>.jsonl`, scanned by the test's leak check, redacted and swept with the run like any actor's. The proxy closes before the records are written and scanned.

### The shape check

- `apps/e2e/src/leaks/shape.ts` checks every frame of a `/signal` socket in a log that carries a shape rule. A sent frame must be text that `parseClientMessage` accepts, of a type the rule's `sends` lists. A received frame must be text that `parseServerMessage` accepts. The `data` of a `relay` message, either way, must decode from base64url to at least 28 bytes (a sealed signal's 12-byte IV and 16-byte tag), must not parse as JSON, and must contain none of `v=0\r\n`, its JSON-escaped form `v=0\\r\\n`, and `candidate:`.
- The markers keep their line end: bare `v=0` is three bytes, which random ciphertext holds about once in 2^24 positions, so the check would fail at random across runs, while `v=0\r\n` matches about once in 2^40. Candidates travel in relay messages as `candidate:…` strings, the form of `RTCIceCandidate.candidate`, without SDP's `a=` prefix, so `a=candidate` would miss them.
- A shape violation fails the test even under `expectLeaks()`, as a server stdout violation does. The report lists them under "Signaling shape violations", by file, record line and rule, and never quotes a frame.
- Only logs that opt in get the check. Today that is the command's, with `sends` set to `host`, `relay`, `refuse` and `path`. A page's frames get none yet (FID-584).

### The command's stdout and stderr

- `commandOutputCaptures` in `apps/e2e/src/leaks/captures.ts` turns them into one capture per line, at points such as `command stdout:1` and `command stderr:3`. On stdout the first exact copy of the link is replaced with `<link>` before the scan, so a second copy, or the link's secret on its own, is still found. stderr is never masked.
- The test hands them to `leaks.capture()` once the command has exited. They stay in memory, the test's leak check scans them, and they are never written to `observations/`.

### Replacements to 0041

In "The leak checks":

- The first bullet reads: "The command is a Node process, not a browser, so the harness records its traffic through a recording proxy in front of the stack (0049) instead of a page listener. The other observation points, the server's stdout and stderr, coturn and the recipient's recorded traffic, see the command's traffic as before."
- The bullet "Accepted gap" reads: "The command's own signaling frames, those the server consumes and doesn't relay (`host` with `turnLinks`, `refuse`, `path`) included, are recorded by the proxy and get the protocol shape check (0049). On the direct path the spec takes, that gap is closed; the frames only the relay fallback sends are not yet exercised (FID-562)."
- The bullet on `apps/e2e/tests/cli-send.spec.ts` reads: "`apps/e2e/tests/cli-send.spec.ts` starts a recording proxy for the actor `command` and runs `fidant -y --origin <the proxy's origin> <file>` with a canary file. The command trusts the proxy's throwaway certificate through `NODE_EXTRA_CA_CERTS`, which adds to Node's own root certificates. It doesn't trust the stack's self-signed certificate, so it reaches the stack only through the proxy. The spec checks that the printed link names the proxy's origin, and the recipient, a recorded page, opens the same path and fragment at the stack's own origin. It downloads the file and checks its SHA-256, and that the command exits 0 with "Delivered". The file and the link's secret are watched. `observations/<test>/command.jsonl` holds the reach check's `HEAD /` and the command's `GET /signals.json`, each with its response, the `/signal` upgrade with its headers, the socket's open and close and every frame both ways; the spec checks that the reach check, the upgrade, a `host` naming the link's ID, a sent `path` and `relay`, and a received `hello`, `joined` and `relay` are there. The test's leak check and the run-level sweep scan that file, and the shape check runs over it with `host`, `relay`, `refuse` and `path` as the types the command sends. The spec also checks that the link is on stdout once and that its secret is not on stderr. Once the command has exited, its stdout and stderr are scanned line by line, with the link allowed once, on stdout only. They are kept in memory and never written to `observations/`."

### Replacement to 0046

In the "Checks" bullet, the last sentence, "Like the command's socket under 0041, its `GET /signals.json` reaches no recorded observation point (FID-566).", reads: "Its `GET /signals.json` goes through the recording proxy in `cli-send.spec.ts` with its socket, and is recorded and scanned with it (0049)."

### Replacements to 0001

In "Observation points", the row "Signaling frames": the sentence "Plus a shape check against `@fidant/protocol`: only known message types and fields. `relay.data` must be ciphertext: decode one, assert it does not parse as JSON and contains no `v=0` or `a=candidate`." reads: "A client outside the browser, such as the `fidant` command, is pointed at a recording proxy in front of the app server, which records its handshake and every frame both ways as a page's are recorded. Plus, for each recorded log that opts in, a shape check against `@fidant/protocol`: only known message types and fields, and only the types that side sends. `relay.data` must be ciphertext: it decodes to at least a sealed signal's IV and tag, does not parse as JSON and contains neither `v=0\r\n`, raw or JSON-escaped, nor `candidate:`. Today only the command's log opts in; a page's frames get no shape check yet (FID-584)."

## Consequences

- 0001's "Signaling frames" observation point now covers the command's socket and its `GET /signals.json`, through the recording proxy it names, and 0041's accepted gap is closed for the direct path.
- The spec takes the direct path only, so the command never sends `host` with `turnLinks` or `refuse` in it. Those frames get the scan and the shape check only once FID-562's relay-fallback spec runs the command through the proxy.
- The shape check runs only on logs that opt in, the command's today. Browser frames get it in FID-584.
- The proxy records no close code or reason, and no ping or pong payload. A secret in a close reason or a ping would not be scanned, and a ping from the command stops at the proxy instead of reaching the server. FID-588 records close codes, reasons and ping and pong payloads, and passes pings and pongs on.
- The command's stdout and stderr are searched only for the test's own secrets, because the run-level sweep never sees them.
- The command talks TLS to the proxy, not to the stack, so the spec no longer runs the command against the stack's own certificate.
- What counts as a leak doesn't change: no class, allowance or exception in 0001 or 0041 changes. No app code changes, so `docs/how-fidant-works.md` and its paths and traces don't change.
