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

| What peer.ts uses                             | werift 0.29.3                                                                                                          | Here                                |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `RTCPeerConnection.generateCertificate`       | Only `RTCDtlsTransport.generateCertificate()` (ECDSA P-256, no arguments)                                              | Added as a static                   |
| `iceServers: []` gathers host candidates only | Falls back to `stun.l.google.com:19302` when no STUN URL is given (`iceUseDefaultStunServer`)                          | Turned off                          |
| `setLocalDescription()` resolves at once      | Resolves only once gathering ends, so an unreachable STUN or TURN URL holds it until it times out (6.4 s for UDP TURN) | Noted (see Crypto and supply chain) |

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

## Restart

`src/restart.ts` restarts ICE in the middle of a transfer from werift to
Chromium, the case the command would meet: the command is always the sender,
so it always restarts, and werift offers while Chromium answers. It shares the
page receiver with the bench (`src/chromium.ts`), which also reports the gaps
between messages, its channel's `readyState` changes and its connection's
state changes. Each run sends 1 GiB paced as the bench sends; at 30 % werift
calls `restartIce`, makes a new offer with `setLocalDescription()`, and
Chromium answers while the sending goes on. `--at 2` never restarts, the
control.

```sh
pnpm --filter @fidant/spike-werift restart --mib 1024 --runs 3 --out results/<date>-restart.json
pnpm --filter @fidant/spike-werift restart --mib 1024 --runs 2 --at 2 --out results/<date>-restart.json
```

`results/2026-12-06-restart.json`, same machine and versions as the
throughput results, load average 18–23 on 12 cores throughout. Times in ms
after `restartIce`:

| Run     | Answer applied | Selected pair changed | werift connected again | Channel changes | Longest gap after restart | Bytes           |
| ------- | -------------- | --------------------- | ---------------------- | --------------- | ------------------------- | --------------- |
| 1       | 33             | 77                    | 88                     | none            | 206 (later 1040)          | 1 GiB, all      |
| 2       | 36             | 88                    | 101                    | none            | 1414                      | 1 GiB, all      |
| 3       | 32             | 87                    | 105                    | none            | 205                       | 1 GiB, all      |
| control | —              | —                     | —                      | none            | 1485 (whole run)          | 1 GiB, all (×2) |

- Both username fragments changed in every run (werift's from 4 characters to
  8, Chromium's to a new 4), and werift gathered 5 new host candidates each
  time.
- The channel stayed `"open"` on both sides: no `closing`, `close` or `error`
  in any run, and every byte arrived.
- werift's `iceConnectionState` goes `new`, `completed`, `checking`, then
  `connected`, and its `connectionState` `connecting`, then `connected`,
  within about 100 ms. Chromium's states didn't change at all. peer.ts reads a
  new path on `connected`, so on werift a restart reports its new path, where
  a browser sender that never leaves `"connected"` reports none.
- The new pair was another host pair, once on IPv4 instead of IPv6, and once
  with Chromium's side as peer-reflexive (its checks arrived before its
  candidates).
- Gaps: up to 1.4 s right after the restart, but the control runs, with no
  restart, had gaps of 1.2 and 1.5 s too. On this loaded machine the gaps
  can't be told apart from the restart's; on a quiet one, rerun.

Not done here:

- The fallback form, `setConfiguration` adding a TURN server and then
  `restartIce`, after which the selected candidate should be `relay`, needs a
  local coturn; it is measured with the TURN runs (`src/turn.ts`).
- A real loss of the path (an interface going down, or packets dropped)
  before the restart. With host candidates on one machine there is no
  interface to drop without root or a packet filter, so the restart here
  replaces a route that still works.

## TURN

`src/turn.ts` starts a local coturn (`turnserver`, 4.19.2) on 127.0.0.1 with
the e2e stack's config, which is production's relay config
(`coturnConfig` in `apps/e2e/src/stack/coturn.ts`), a secret made per run,
credentials minted as the server mints them (`iceServersFor` in
`apps/server/src/turn.ts`) and a self-signed certificate made per run for
TLS. This user may not bind port 443, so TLS ran on a free port. coturn's log
goes to `.runs/`, which is not committed. Each case sends 100 MiB from werift,
paced as the bench sends, to werift in a forked Node process or to headless
Chromium, both sides with `iceTransportPolicy: "relay"` and the case's one
TURN URL. Chromium trusts the certificate by its public key
(`--ignore-certificate-errors-spki-list`, as `apps/e2e/playwright.config.ts`
does), werift through its own `turnTlsOptions: { ca }`, which it hands to
Node's `tls.connect`.

```sh
pnpm --filter @fidant/spike-werift turn --mib 100 --runs 3 --out results/<date>-turn.json
```

`results/2026-12-06-turn.json`, same machine and versions as above, load
average 12–26 on 12 cores. Median of 3 runs, range in brackets; speed in
MiB/s, CPU in seconds:

| Sender → receiver | TURN URL              | MiB/s            | Sender CPU | Receiver CPU |
| ----------------- | --------------------- | ---------------- | ---------- | ------------ |
| werift → werift   | `turn:` (UDP)         | 22.5 (21.6–25.0) | 4.0        | 3.8          |
| werift → Chromium | `turn:` (UDP)         | 23.2 (12.6–29.0) | 3.7        | 6.5          |
| werift → werift   | `turn:?transport=tcp` | 10.5 (6.8–12.4)  | 3.6        | 3.6          |
| werift → Chromium | `turn:?transport=tcp` | 18.0 (15.1–49.3) | 3.1        | 6.1          |
| werift → werift   | `turns:` (TLS)        | 26.9 (25.4–27.3) | 3.3        | 3.2          |
| werift → Chromium | `turns:` (TLS)        | 20.4 (18.7–23.4) | 3.8        | 7.4          |

- Every case connected relay to relay on IPv4 on both sides, and every byte
  arrived. Chromium's stats name the relay protocol it used (`udp`, `tcp`,
  `tls`, matching the URL); werift's stats have no `relayProtocol`.
- The TCP runs met the highest load of the run (17–25), so their spread says
  more about the machine than about TCP.

The certificate: werift to Chromium over `turns:` with no trust given to
werift, while Chromium trusts the certificate, opened no channel in 30 s. The
same case with `turnTlsOptions.ca` opened every time. werift's TLS transport
calls `tls.connect({ ...turnTlsOptions, host, port })`, so Node's defaults
apply: the chain is verified and the name is checked against the URL's host
(the host name, not an address werift resolved; an alternate server from a
300 redirect is checked against the configured name). So werift refuses a
TURN server it can't verify, as a browser does.

The fallback, the form a command would use when the direct path fails: werift
and Chromium connect on host candidates, werift calls `setConfiguration` with
the TURN server (`turn:`, UDP) and `iceTransportPolicy: "relay"`, then
`restartIce` and a new offer, and then sends 100 MiB on the same channel.
The page has the TURN server from the start with policy `"all"`, as a
recipient the server handed it to would; coturn denies private peers
(production's `denied-peer-ip`), so werift's relay reaches Chromium only
through Chromium's loopback mapping on the same coturn.

- werift accepted the changed policy (`getConfiguration()` reads `"relay"`
  after it; no error).
- werift's selected pair became relay (local) to server-reflexive (Chromium)
  65–284 ms after `restartIce`, and its connection was `connected` again
  10–15 ms later. Chromium ended on server-reflexive to werift's relay.
- The channel stayed open and carried all 100 MiB after the restart, in all 3
  runs, at 5.8–8.7 MiB/s, slower than relay to relay; not looked into.

## Crypto and supply chain

`src/supply.ts` checks what werift loads, bundles to, depends on and
negotiates, next to node-datachannel. It records no addresses or credentials,
and counts npm maintainers rather than naming them.

```sh
pnpm --filter @fidant/spike-werift supply --out results/<date>-supply.json
```

`--skip-npm` leaves out `npm view` (the only step that needs the registry),
`--skip-chromium` the DTLS check and `--skip-turn` the coturn check.
`results/2026-12-06-supply.json`, same machine and versions as above, esbuild
0.28.2.

What loads: a forked child registers a load hook (`module.registerHooks`),
imports the wrapper and opens a channel between two connections.

| Wrapper                     | Files | JavaScript | Native addon                                   |
| --------------------------- | ----- | ---------- | ---------------------------------------------- |
| werift (`src/rtc.ts`)       | 83    | 6.5 MB     | none                                           |
| ndc (`apps/cli/src/rtc.ts`) | 22    | 71 KB      | `node_datachannel.node`, 8.7 MB (darwin-arm64) |

- All of it loads on import; opening a channel loads nothing more.
- mediabunny (a media muxing library, MPL-2.0) loads: 71 files, 2.3 MB.
  `werift/polyfill`'s bundle imports it at the top for its media registers,
  which a data channel never uses. multicast-dns loads too (with dns-packet,
  `@leichtgewicht/ip-codec` and thunky, 65 KB together), for mDNS candidates.
- werift itself loads twice: `lib/index.mjs` (2.1 MB, for
  `RTCDtlsTransport.generateCertificate`) and `lib/polyfill/index.mjs`
  (2.1 MB), two separate esbuild bundles of the same sources. The polyfill
  bundle doesn't export `RTCDtlsTransport`, so a wrapper that needs the
  static imports both.

The bundle: esbuild bundles `src/rtc.ts` for Node to 2.8 MB (650 KB gzipped),
1.3 MB minified (355 KB gzipped). Tree shaking keeps only 3 KB of mediabunny
and drops the second werift copy's unused parts; dns-packet is the next
largest at 61 KB. node-datachannel can't be bundled: it is 0.7 MB of
JavaScript plus the 8.7 MB native addon for each platform.

Dependencies, walked through pnpm's store:

| Library          | Packages | Installed | Top package on npm                                                                          |
| ---------------- | -------- | --------- | ------------------------------------------------------------------------------------------- |
| werift           | 11       | 30.1 MB   | MIT, 1 maintainer, 248 versions since 2020-08; 25 in the last year, median 5.5 days apart   |
| node-datachannel | 3        | 9.4 MB    | MPL 2.0, 1 maintainer, 96 versions since 2020-07; 13 in the last year, median 28 days apart |

- werift is 17.9 MB of it (CommonJS output, source maps and three ESM
  bundles) and mediabunny 11.9 MB; mediabunny has 1 maintainer and published
  122 versions in the last year, a median of 2 days apart. The rest is
  `buffer`, `base64-js`, `ieee754`, multicast-dns and its three, and two
  `@types` packages mediabunny lists as dependencies.
- Licenses: MIT, except mediabunny (MPL-2.0, as node-datachannel) and
  ieee754 (BSD-3-Clause). werift ships `THIRD_PARTY_LICENSES_LIBWEBRTC.txt`:
  parts are ported from libwebrtc (BSD-style with a patent grant).
- Every dependency is plain JavaScript with no install script; the install
  is the same on every platform.

The crypto, read in werift 0.29.3's `lib/` (tsc's CommonJS output of the
sources its `.mjs` bundles are built from; paths below are under `lib/`):

- Every primitive is `node:crypto`, so OpenSSL: AES-128-GCM records
  (`createCipheriv`, `dtls/src/cipher/suites/aead.js`,
  `dtls/src/cipher/tls13/aead.js`), P-256 ECDH (`createECDH`,
  `dtls/src/cipher/ec.js`), X25519 (`generateKeyPairSync`, `diffieHellman`,
  `dtls/src/cipher/namedCurve.js`, `prf.js`), ECDSA and RSA signatures
  (`sign`, `createSign`, `createVerify`), HMAC and SHA-256, `randomBytes`
  (`dtls/src/handshake/random.js`, ICE credentials in `ice/src/helper.js`)
  and `timingSafeEqual` for Finished, cookies and STUN integrity. The script
  lists all 44 files that import `node:crypto`.
- No JavaScript crypto library is installed or vendored: none of `@noble`,
  `elliptic`, `aes-js`, `node-forge`, `@peculiar`, `asn1js`, `pkijs`,
  `tweetnacl`, `@fidm`, `bn.js` or `jsrsasign` in the tree, and no AES, GHASH
  or curve arithmetic in werift's own files. `Math.random` is used only for
  timer jitter and a test-only loss simulation.
- Written in werift's own JavaScript on top of those primitives: the whole
  DTLS state machine, record layer, replay window and handshake parsing
  (`dtls/src/`); the TLS 1.2 PRF and extended master secret over `createHmac`
  (`dtls/src/cipher/prf.js`); HKDF-Extract and HKDF-Expand-Label for
  DTLS 1.3, composed over `createHmac` rather than `hkdfSync`
  (`dtls/src/cipher/tls13/hkdf.js`); each record's AEAD nonce (salt, then
  epoch and sequence number) and additional data, so a nonce is unique only
  while the record layer never reuses a sequence number in an epoch; the DER
  encoding of its certificate (`dtls/src/context/certificate.js`,
  `common/src/asn1.js`; parsing is `X509Certificate`); STUN
  MESSAGE-INTEGRITY and the SCTP cookie HMAC (`ice-server/src/stun/message.js`,
  `sctp/src/sctp.js`). That is the same work libdatachannel does in C++ on
  OpenSSL or GnuTLS, now in a younger codebase with one maintainer.
- DTLS versions: 1.2 and 1.3 (`dtls/src/version.js`). With no
  `dtls.protocolVersions` (the default, `webrtc/src/api/peerConfig.js`) it
  speaks 1.2 only.
- Cipher suites: `TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256` and
  `TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256` for 1.2, `TLS_AES_128_GCM_SHA256`
  for 1.3, nothing else; curves x25519 and secp256r1
  (`dtls/src/cipher/const.js`).
- The certificate: a new ECDSA P-256 key, a v3 certificate with no
  extensions, valid 10 years, subject `C=AU, ST=Some-State, O=Internet
  Widgits Pty Ltd`, a random 8-byte serial, signed ecdsa-with-SHA256
  (`dtls/src/context/cipher.js` `createSelfSignedCertificateWithKey`). The
  polyfill makes one per connection (`webrtc/src/transport/dtls.js`).
- The peer: its certificate must match an `a=fingerprint` of the strongest
  algorithm the remote SDP lists, sha-512 down to sha-1
  (`webrtc/src/transport/dtls-fingerprint.js`), checked in the handshake
  through the socket's `verifyRemoteCertificate`
  (`webrtc/src/transport/dtls.js`, `dtls/src/client.js`, `server.js`). The
  handshake's ServerKeyExchange and CertificateVerify signatures are verified
  with the certificate's key and Finished with `timingSafeEqual`
  (`dtls/src/cipher/signature12.js`). The certificate's own self-signature
  isn't checked, as in browsers: the fingerprint binds it. The wrong
  fingerprint test in `src/rtc.test.ts` shows the check refusing.

What Chromium negotiates, from its `getStats` transport, for a 1 MiB transfer
from Node with host candidates:

| Sender                                     | DTLS | Cipher                                    |
| ------------------------------------------ | ---- | ----------------------------------------- |
| werift (default)                           | 1.2  | `TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256` |
| werift, `protocolVersions: ["1.3", "1.2"]` | 1.3  | `TLS_AES_128_GCM_SHA256`                  |
| node-datachannel                           | 1.2  | `TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256` |

werift reports the same version and cipher in its own stats;
node-datachannel's stats have neither. Chromium 159 takes DTLS 1.3 when
werift offers it.

Several STUN and TURN servers: werift 0.29.3 uses every STUN and every TURN
URL of every `iceServers` entry (`webrtc/src/utils.js` `parseIceServers`,
`ice/src/candidateGatherer.js`), not only the first of each, as an earlier
note here said. Checked with coturn: werift to werift, relay only, with a
dead TURN URL (a free port with nothing on it) before the live one, as two
entries or as two URLs of one entry, connected through the live relay every
time. But it took 12.9 s, against 0.4 s with the live URL alone: the relay
candidate comes out in a few milliseconds, but `setLocalDescription()` waits
for the whole gathering (`webrtc/src/peerConnection.js`, `await
this.gatherCandidates()`), 6.4 s for the dead UDP allocation to give up, on
each side. A browser resolves it at once and trickles. fidant.se hands its
relay as three URLs (`apps/server/relays.json`: STUN, TURN over UDP and TURN
over TLS on 443), so on a network that drops UDP, werift's offer, and each
restart's, would wait for the UDP ones to time out first.
