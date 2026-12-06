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
