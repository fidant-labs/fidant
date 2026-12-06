# werift spike (FID-718)

Throwaway code that answers FID-718: can werift (pure-TypeScript WebRTC,
`werift` 0.29.3) replace node-datachannel in the `fidant` command, so that the
command can restart ICE (`capability:restarts` in `apps/cli/src/parity.ts`).
Nothing here ships: `apps/cli` and `packages/` are unchanged, and the gap stays
open.

## The wrapper

`src/rtc.ts` is `WeriftRTC`, shaped like `apps/cli/src/rtc.ts`'s `NodeRTC`, so
`packages/transfer/src/peer.ts` takes it as `rtc`. werift's polyfill class
(`createPolyfillRTCPeerConnection` from `werift/polyfill`) covers almost all of
what peer.ts uses. The gaps, each filled in `src/rtc.ts`:

| What peer.ts uses                             | werift 0.29.3                                                                                 | Here                               |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------- |
| `RTCPeerConnection.generateCertificate`       | Only `RTCDtlsTransport.generateCertificate()` (ECDSA P-256, no arguments)                     | Added as a static                  |
| `iceServers: []` gathers host candidates only | Falls back to `stun.l.google.com:19302` when no STUN URL is given (`iceUseDefaultStunServer`) | Turned off                         |
| Every server in `iceServers`                  | Only the first STUN and the first TURN server are used                                        | Noted; fidant.se hands one of each |

Checked by `src/rtc.test.ts` and needing no change: `setLocalDescription()`
with no argument, candidates as `candidate:…` with `usernameFragment` (werift's
server-reflexive candidates carry none, which peer.ts accepts), a fresh
certificate per connection (the one handed in, or werift's own when none is),
`setConfiguration({...getConfiguration(), iceServers})`, `restartIce`, and the
data channel's `binaryType` `"arraybuffer"`, `onopen` and `label`/`ordered`.

The fingerprint check: werift refuses a DTLS certificate that differs from the
remote SDP's `a=fingerprint` (an `RTCError` with `errorDetail`
`"fingerprint-failure"`). The test connects two werift connections, swaps the
answer's fingerprint for another certificate's, and sees ICE connect, then the
connection fail with no channel open; the same pair with the real fingerprint
opens.

The restart: the test runs `createSenderPeer` and `createRecipientPeer` from
`@fidant/transfer/peer`, both on werift, with an in-memory signaling relay. The
channel opens, the recipient stalls as on a dropped route, and the sender's
`rejoined` makes a `restart-offer` that the recipient answers with a
`restart-answer`. Both ICE username fragments change, and the same channel stays
open and carries a message afterwards.

## Tests

```sh
pnpm --filter @fidant/spike-werift test
```

`pnpm check` at the root lints, typechecks and tests this package too. The
tests run offline in under a second and need no browser.

## Throughput

`src/bench.ts` sends from Node, as the command always sends, with werift
(`src/rtc.ts`) or node-datachannel (`apps/cli/src/rtc.ts`, imported as is) to
a receiver in a forked Node process on the same library (`src/receiver.ts`,
signaling over IPC) or in headless Chromium (Playwright, `about:blank`,
signaling through `page.evaluate` and `exposeFunction`). It sends as
`packages/transfer/src/send-file.ts` does: chunks of
`min(MAX_CHUNK_BYTES, maxMessageSize - FRAME_OVERHEAD_BYTES)` (48 KiB here),
pausing above `BUFFER_HIGH_BYTES` until `bufferedamountlow` at
`BUFFER_LOW_BYTES`. It leaves out encryption, hashing, file reads and the
CREDIT window. A run is a new connection, host candidates only, timed from the
first send to the receiver's report that it counted every byte, and stopped
after 10 minutes. CPU is the sender's `process.cpuUsage()` over that window,
the Node receiver's own, and Chromium's summed `ps -o time=` over its
processes.

```sh
pnpm --filter @fidant/spike-werift exec playwright install chromium  # once per machine
pnpm --filter @fidant/spike-werift bench --impl werift|ndc --peer node|chromium \
  --sizes 100,1024 --runs 3 --out results/<date>-throughput.json
```

`results/2026-12-06-throughput.json`: Apple M2 Pro (12 cores), macOS 26
(Darwin 25.6.0), Node 26.10.0, werift 0.29.3, node-datachannel 0.33.6,
Chromium 159.0.8154.6 headless. Median of 3 runs, range in brackets; sizes in
MiB, speed in MiB/s, CPU in seconds. The machine was busy with other work
(load average about 20 on 12 cores at the end), so the spread is wide and the
numbers are a floor, not a ranking to two digits. No run failed or hit the cap.

| Sender → receiver | Size | MiB/s            | Sender CPU | Receiver CPU |
| ----------------- | ---- | ---------------- | ---------- | ------------ |
| werift → werift   | 100  | 12.7 (7.3–19.9)  | 4.2        | 4.0          |
| werift → werift   | 1024 | 17.9 (10.1–31.3) | 38.4       | 38.6         |
| werift → Chromium | 100  | 31.4 (11.7–38.6) | 3.0        | 3.8          |
| werift → Chromium | 1024 | 38.6 (31.8–41.6) | 27.8       | 37.8         |
| ndc → ndc         | 100  | 34.1 (33.6–34.8) | 3.7        | 4.3          |
| ndc → ndc         | 1024 | 15.7 (14.1–31.8) | 41.0       | 42.8         |
| ndc → Chromium    | 100  | 5.6 (5.4–10.5)   | 6.2        | 6.9          |
| ndc → Chromium    | 1024 | 13.4 (11.7–17.3) | 56.5       | 55.8         |

To Chromium, the case the command meets, werift sent about three times as
fast as node-datachannel and with about half the sender CPU.

The Node receiver names the answer's type (`setLocalDescription({ type:
"answer" })`): node-datachannel's polyfill keeps `signalingState` at `"stable"`
after a remote offer, so `NodeRTC`'s no-argument form makes a new offer
instead. The command only offers, so it never meets this.
