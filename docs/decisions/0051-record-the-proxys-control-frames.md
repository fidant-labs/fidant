# 0051: Recording the control frames of the command's signaling socket

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-588
- Features: leaks

This record amends 0049 (`0049-record-the-commands-signaling.md`). Read 0049's third bullet under "The recording proxy", the one that begins "It adds the records a page's recorder writes", in "Decision" and its fourth bullet under "Consequences" with the replacements under "Replacements to 0049" below. Read 0049 with this one.

## Context

- 0049's recording proxy records every text and binary frame of the `fidant` command's signaling socket, but none of its control frames. A `websocket-close` record holds no close code or reason, and `ws` answers pings on each side of the proxy itself, so pings and pongs were neither recorded nor passed on.
- A close frame's reason can hold up to 123 bytes, and a ping's or pong's application data up to 125 bytes (RFC 6455, sections 5.5 and 5.5.1), which is room for the 43-character link secret. A regression that put a secret in either place would pass `apps/e2e/tests/cli-send.spec.ts`.
- In the test, a ping from the command stopped at the proxy, and the server's heartbeat ping (`HEARTBEAT_MS` in `apps/server/src/signaling.ts`, every 30 s) was answered by the proxy, not by the command. In production both reach the other end.
- Each side of a WebSocket sends its own close frame. `ws` answers a close frame with one that echoes its code and reason, so one socket's close can carry two different reasons, one each way.
- `ws` takes `autoPong: false` on a client and on a server (`lib/websocket.js` and `lib/websocket-server.js` in the 8.23.1 that `apps/e2e` installs), which leaves a ping for the code to answer.
- A page's recorder (Playwright's `WebSocket` events) sees no control frames, so a page's records can't get them.

## Options considered

| Option                                                                       | For                                                                                                                                                                         | Against                                                                                                                                                                         |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One record per control frame, `control-sent` and `control-received` (chosen) | Each close frame, ping and pong is recorded in its direction, like a data frame: a ping or pong in order with the frames, a close frame once that side's socket has closed. | Two new record types. A page's log never holds one.                                                                                                                             |
| A close code and reason on the `websocket-close` record                      | No new record type for closes.                                                                                                                                              | One record per socket holds one close frame, but each side sends its own. Pings and pongs would still need records of their own.                                                |
| Captures given to `leaks.capture()`, as for the command's output             | Nothing written to disk.                                                                                                                                                    | The run-level sweep never sees them, and the records in `observations/` would no longer show everything that went over the socket. Nothing in a control frame should be secret. |

## Decision

- `apps/e2e/src/observations.ts` gets the record `control-sent` or `control-received`, with "sent" meaning from the command to the server, as for frames. It holds the frame's `opcode` (`ping`, `pong` or `close`) and its `payload`: a ping's or pong's application data as base64, with `base64: true`, or a close frame's reason as text, with its status `code` when the frame carried one. `controlRecord` in `apps/e2e/src/recorder.ts` makes it.
- `recordCaptures` in `apps/e2e/src/leaks/captures.ts` turns each one's payload into a capture, decoded from base64 where it is, at points such as `…/command.jsonl#12 control-sent.payload`. So the test's leak check and the run-level sweep scan it, as they scan a frame.
- The recording proxy runs both of its `ws` sockets with `autoPong: false`. It records each ping and pong and passes it on to the other side with its data, both ways, so the answer to a ping comes from the far end. A ping or pong the server sends before the command's side of the socket is open waits with that side's early frames and goes on once it is open.
- It records each close frame that each side sends, with its code and reason, once that side's socket has closed, which `ws` reports only after the closing handshake, so a frame from the other side that came after the close frame can come before its record: `ws` reports 1005 for a close frame with no code, which is recorded with no `code`, and 1006 when no close frame came, which records nothing. The `websocket-close` record now comes once both sides have closed, after both close frames.
- Pings, pongs and close frames get no shape check: the shape check reads only `frame-sent` and `frame-received`.

### Replacements to 0049

- In "Decision", under "The recording proxy", the sentence "A `websocket-close` record holds no close code or reason, and `ws` answers pings on each side of the proxy, so ping and pong payloads are neither recorded nor passed on." reads: "It also records every control frame both ways as `control-sent` or `control-received`: each ping and pong with its data, which it passes on instead of answering, and each side's close frame with its code and reason. `websocket-close` comes once both sides have closed (0051)."
- In "Consequences", the bullet "The proxy records no close code or reason, and no ping or pong payload. A secret in a close reason or a ping would not be scanned, and a ping from the command stops at the proxy instead of reaching the server. FID-588 records close codes, reasons and ping and pong payloads, and passes pings and pongs on." reads: "The proxy records close codes and reasons and ping and pong data, and passes pings and pongs on, so the test's leak check and the run-level sweep scan them (0051)."

## Consequences

- A secret in a close reason, a ping or a pong on the command's socket is now found by the test's leak check and by the run-level sweep.
- The server's heartbeat pings reach the command through the proxy and its pongs come back from the command, as in production. A command that stopped answering pings would now be dropped by the server in the test too.
- `cli-send.spec.ts` doesn't reliably exercise either today. The command asks for close 1000 (`signaling.close()` in `packages/transfer/src/signaling-client.ts`) just before `process.exit`, so its close frame reaches the proxy only if it is sent before the process ends: in a run on 2026-12-02 it did not, and the log held no control frame. Its run is also shorter than the server's 30-second heartbeat, so no ping is sent. The proxy's unit tests (`apps/e2e/src/stack/recording-proxy.test.ts`) cover pings, pongs and close frames both ways.
- A page's records still hold no control frame, because Playwright reports none.
- What counts as a leak doesn't change: no class, allowance or exception in 0001, 0041 or 0049 changes. No app code changes, so `docs/how-fidant-works.md` and its paths and traces don't change.
