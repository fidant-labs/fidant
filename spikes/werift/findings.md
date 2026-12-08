# werift spike findings (FID-718)

- Date: 2026-12-06
- Linear: FID-718
- Code and how to run it: `README.md` in this directory
- Raw results: `results/2026-12-06-{throughput,restart,turn,supply}.json`

These findings recommend. They change no decision record and no shipped code: `apps/cli` and `packages/` are unchanged, and `capability:restarts` stays a gap in `apps/cli/src/parity.ts`. Follow-ups lists the issues that would carry out the recommendation.

## How it was measured

One laptop: MacBook Pro, Apple M2 Pro (12 cores), macOS 26 (Darwin 25.6.0, arm64). Node 26.10.0, werift 0.29.3, node-datachannel 0.33.6, Playwright's headless Chromium 159.0.8154.6, coturn 4.19.2, esbuild 0.28.2. Everything ran on loopback, with no internet.

- **The machine was loaded.** Other work ran throughout. The load average was about 20 on 12 cores at the end of the throughput runs (read by hand; the throughput file has no load figures), 17 to 23 during the restart runs and 12 to 26 during the TURN runs (both in their files). So every speed here is a floor, the spread is wide, and a difference of less than about a factor of two between two rows means nothing. The supply check measures no speed.
- **The sender is always Node,** as the command always sends: werift (`src/rtc.ts`) or node-datachannel (`apps/cli/src/rtc.ts`, imported as is). The receiver is the same library in a forked Node process (signaling over IPC) or headless Chromium on `about:blank` (signaling through `page.evaluate` and `exposeFunction`).
- **Sending is paced as `packages/transfer/src/send-file.ts` paces it:** chunks of `min(MAX_CHUNK_BYTES, maxMessageSize - FRAME_OVERHEAD_BYTES)`, 48 KiB here, pausing above `BUFFER_HIGH_BYTES` until `bufferedamountlow` at `BUFFER_LOW_BYTES`. It leaves out encryption, hashing, file reads and the CREDIT window, so it measures the transport alone.
- **A run is a new connection,** host candidates only unless a TURN case says otherwise, timed from the first send to the receiver's report that it counted every byte, and stopped after 10 minutes. No run hit the cap, and every byte arrived in every run.
- **CPU** is the sender's `process.cpuUsage()` over that window, the Node receiver's own, and Chromium's summed `ps -o time=` over its processes.
- MiB/s is 2^20 bytes per second. Tables show the median of 3 runs, with the range in brackets.

## Answers to the issue's questions

### Q1. Does werift's API fit what peer.ts uses?

Yes, with two small gaps, both filled in `src/rtc.ts`, and one behaviour that can't be filled there (Blockers, A). werift's polyfill class (`createPolyfillRTCPeerConnection` from `werift/polyfill`) does the rest as a browser does. `src/rtc.test.ts` checks each row.

| What peer.ts uses                                                                     | werift 0.29.3                                                                               | In `src/rtc.ts`                 |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------- |
| `new rtc({ iceServers, certificates })`                                               | Yes; uses the certificate handed in, or makes its own per connection                        | As is                           |
| `RTCPeerConnection.generateCertificate`                                               | Only `RTCDtlsTransport.generateCertificate()` (ECDSA P-256, no arguments)                   | Added as a static               |
| `iceServers: []` gathers host candidates only                                         | Falls back to `stun.l.google.com:19302` (`iceUseDefaultStunServer`)                         | Turned off                      |
| `setLocalDescription()` with no argument                                              | Yes                                                                                         | As is                           |
| `setLocalDescription()` resolves at once, candidates trickle                          | Resolves only once gathering ends; candidates still come out through `onicecandidate` early | Not fillable here (Blockers, A) |
| `onicecandidate`: `candidate:…` with `usernameFragment`                               | Yes; server-reflexive candidates carry no `usernameFragment`, which peer.ts accepts         | As is                           |
| `onconnectionstatechange`, `connectionState`, `iceConnectionState`, `ondatachannel`   | Yes                                                                                         | As is                           |
| `createDataChannel(label, { ordered })`, `binaryType = "arraybuffer"`, channel events | Yes, `bufferedAmount` and `bufferedAmountLowThreshold` included                             | As is                           |
| `getStats()`: transport `selectedCandidatePairId`, candidate pairs, `candidateType`   | Yes; local relay candidates have no `relayProtocol`                                         | As is                           |
| `getConfiguration` / `setConfiguration`, `iceTransportPolicy` changes                 | Yes; `setConfiguration({ ...getConfiguration(), iceServers })` takes its own output         | As is                           |
| `restartIce()`                                                                        | Yes: new ufrag and password, new gathering, same channel                                    | As is                           |
| `sctp.maxMessageSize`                                                                 | Yes                                                                                         | As is                           |
| Several STUN and TURN URLs                                                            | Uses every STUN and TURN URL of every entry (`webrtc/src/utils.js` `parseIceServers`)       | As is                           |

A note written with the first commit said werift used only the first STUN and the first TURN URL. That was wrong: the supply check showed it uses all of them, and the note in `src/rtc.ts` was corrected with it.

node-datachannel's polyfill keeps `signalingState` at `"stable"` after a remote offer, so the bench's Node receiver names the answer's type for it. The command only offers, so it never meets this.

### Q2. How fast is werift, and how much CPU does it use?

`results/2026-12-06-throughput.json`. Size in MiB, CPU in seconds.

| Sender → receiver | Size | MiB/s            | Sender CPU | Receiver CPU |
| ----------------- | ---: | ---------------- | ---------: | -----------: |
| werift → werift   |  100 | 12.7 (7.3–19.9)  |        4.2 |          4.0 |
| werift → werift   | 1024 | 17.9 (10.1–31.3) |       38.4 |         38.6 |
| werift → Chromium |  100 | 31.4 (11.7–38.6) |        3.0 |          3.8 |
| werift → Chromium | 1024 | 38.6 (31.8–41.6) |       27.8 |         37.8 |
| ndc → ndc         |  100 | 34.1 (33.6–34.8) |        3.7 |          4.3 |
| ndc → ndc         | 1024 | 15.7 (14.1–31.8) |       41.0 |         42.8 |
| ndc → Chromium    |  100 | 5.6 (5.4–10.5)   |        6.2 |          6.9 |
| ndc → Chromium    | 1024 | 13.4 (11.7–17.3) |       56.5 |         55.8 |

- To Chromium, the case the command meets, werift sent about three times as fast as node-datachannel, with about half the sender CPU. Both differences are bigger than the spread, but the machine was loaded, so read this as "werift is not slower", not as a factor of three.
- Node to Node, the two libraries overlap within the spread. The command never sends to Node.
- werift's CPU per byte is about the same at 100 MiB and 1 GiB, so it doesn't grow with the transfer.

### Q3. Can werift restart ICE in the middle of a transfer?

Yes. `results/2026-12-06-restart.json`: werift sends 1 GiB to Chromium. At 30 % it calls `restartIce`, makes a new offer with `setLocalDescription()`, and Chromium answers while the sending goes on. werift offers and Chromium answers, as with the command, which always sends and so always restarts. `--at 2` never restarts, the control. Times in ms after `restartIce`:

| Run     | Answer applied | Selected pair changed | werift connected again | Channel changes | Longest gap after restart | MiB/s, whole run |
| ------- | -------------: | --------------------: | ---------------------: | --------------- | ------------------------- | ---------------: |
| 1       |             33 |                    77 |                     88 | none            | 206 (later 1040)          |             22.4 |
| 2       |             36 |                    88 |                    101 | none            | 1414                      |             39.2 |
| 3       |             32 |                    87 |                    105 | none            | 205                       |             30.8 |
| control |              – |                     – |                      – | none            | 1485 (whole run)          |    32.7 and 30.2 |

- Both ICE username fragments changed in every run, and werift gathered 5 new host candidates each time.
- The channel stayed `"open"` on both sides: no `closing`, `close` or `error` in any run, and all 1 GiB arrived each time.
- werift's `connectionState` went `connecting`, then `connected` again, within about 100 ms. Chromium's didn't change. peer.ts reads a new path on `connected`, so on werift a restart reports its new path.
- The new pair was another host pair. Once, Chromium's side was peer-reflexive: its checks arrived before its candidates.
- Delivery stalled right at the restart in 3 of 3 runs. In `restart.gaps` (ms after `restartIce` the gap ended, length), each run has a gap that starts 11 to 16 ms after `restartIce`: 206 ms, 1414 ms and 205 ms long. The control's gaps (122 ms to 1.5 s, with no restart) fall at unrelated times. So gaps of this size happen under this load anyway, and the size of these three may be inflated, but their timing ties them to the restart. Whether a stall at each restart (about 200 ms in 2 of 3 runs, 1.4 s in the third) matters is not measured (Blockers, D).
- The fallback form, `setConfiguration` adding TURN and then `restartIce`, works too (Q5).
- In `src/rtc.test.ts`, peer.ts's own restart (`rejoined`, `restart-offer`, `restart-answer`) runs between two werift peers, with the channel open throughout.

Not tested: a real loss of the path before the restart, such as an interface going down or packets dropped. On one machine with host candidates there is no path to drop without root or a packet filter, so every restart here replaced a path that still worked.

### Q4. Is werift safe to put in the command?

It checks what it must, and it builds on OpenSSL through `node:crypto`. But its DTLS is younger code, written in JavaScript by one maintainer, where node-datachannel uses libdatachannel's C++. That is the main cost of a swap, and why a decision record comes first (Follow-ups). `results/2026-12-06-supply.json`; paths below are under werift's `lib/`.

The hard gate passed: werift refuses a peer whose DTLS certificate doesn't match the remote SDP's `a=fingerprint`. The test swaps the answer's fingerprint for another certificate's. ICE connects, then the connection fails, and no channel opens. The `RTCError` with `errorDetail` `"fingerprint-failure"` was read by hand in werift's `lib/`, not measured. The same pair with the real fingerprint opens.

- **DTLS versions:** 1.2 by default; 1.3 only when `dtls.protocolVersions` asks for it. Chromium 159 negotiated `TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256` on DTLS 1.2 with werift's default and with node-datachannel, and `TLS_AES_128_GCM_SHA256` on DTLS 1.3 when werift offered `["1.3", "1.2"]`.
- **Cipher suites:** `TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256` and `TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256` (1.2), `TLS_AES_128_GCM_SHA256` (1.3), nothing else. Curves x25519 and secp256r1 (`dtls/src/cipher/const.js`).
- **Primitives:** every one is `node:crypto`: AES-128-GCM, P-256 ECDH, X25519, ECDSA and RSA signatures, HMAC, SHA-256, `randomBytes` for handshakes and ICE credentials, and `timingSafeEqual` for Finished, cookies and STUN integrity. 44 files import it. No JavaScript crypto library is installed or vendored (read by hand in werift's `lib/` and its dependency list, not measured), and werift's own files have no AES, GHASH or curve arithmetic. `Math.random` serves only timer jitter and a test-only loss simulation.
- **Written by hand in JavaScript** over those primitives: the DTLS state machine, record layer, replay window and handshake parsing (`dtls/src/`); the TLS 1.2 PRF and extended master secret (`dtls/src/cipher/prf.js`); HKDF-Extract and HKDF-Expand-Label for DTLS 1.3 over `createHmac`, not `hkdfSync` (`dtls/src/cipher/tls13/hkdf.js`); each record's AEAD nonce and additional data, so a nonce is unique only while the record layer never reuses a sequence number in an epoch; the DER encoding of its certificate; STUN MESSAGE-INTEGRITY and the SCTP cookie HMAC. libdatachannel does the same work in C++ over OpenSSL or GnuTLS.
- **The peer's certificate:** it must match an `a=fingerprint` of the strongest algorithm the remote SDP lists, sha-512 down to sha-1 (`webrtc/src/transport/dtls-fingerprint.js`). The handshake's signatures are verified with that certificate's key. Its self-signature isn't checked, as in browsers: the fingerprint binds it.
- **sha-1:** werift accepts a remote SDP whose only fingerprint is sha-1. Our pages always send sha-256, and anyone who can change the SDP in transit can replace the fingerprint anyway, so this opens nothing new today. A swap could refuse anything weaker than sha-256 in the wrapper.
- **Its own certificate:** a new ECDSA P-256 key per connection, a v3 certificate with no extensions, valid 10 years, OpenSSL's default subject (`O=Internet Widgits Pty Ltd`), a random 8-byte serial, signed ecdsa-with-SHA256.
- **TURN over TLS:** werift verifies the server's certificate chain and name, as Node's `tls.connect` does (Q5).

Supply chain:

| Library          | Packages | Installed | Native addon                                | Top package on npm                                                                          |
| ---------------- | -------: | --------: | ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| werift           |       11 |   30.1 MB | none                                        | MIT, 1 maintainer, 248 versions since 2020-08; 25 in the last year, median 5.5 days apart   |
| node-datachannel |        3 |    9.4 MB | 8.7 MB per platform (darwin-arm64 measured) | MPL 2.0, 1 maintainer, 96 versions since 2020-07; 13 in the last year, median 28 days apart |

- **What loads:** importing the wrapper loads 83 files, 6.5 MB of JavaScript; opening a channel loads nothing more. node-datachannel loads 22 files, 71 KB, plus its 8.7 MB addon.
- **mediabunny,** a media muxing library (MPL-2.0, 11.9 MB installed, 1 maintainer, 122 versions in the last year, a median of 2 days apart), loads at runtime: 71 files, 2.3 MB. The `werift/polyfill` bundle imports it at the top for media, which a data channel never uses.
- **werift loads twice:** `lib/index.mjs` (2.1 MB, for `RTCDtlsTransport.generateCertificate`) and `lib/polyfill/index.mjs` (2.1 MB), two separate bundles of the same sources. The polyfill bundle doesn't export `RTCDtlsTransport`.
- multicast-dns and its three dependencies (65 KB) load for mDNS candidates.
- **The bundle:** esbuild bundles `src/rtc.ts` for Node to 2.8 MB (650 KB gzipped), 1.3 MB minified (355 KB gzipped). Tree shaking keeps 3 KB of mediabunny. node-datachannel can't be bundled: 0.7 MB of JavaScript plus a native addon per platform.
- Every dependency is plain JavaScript with no install script (read by hand in each `package.json`, not measured), so the install is the same on every platform. Licences: MIT, except mediabunny (MPL-2.0, as node-datachannel) and ieee754 (BSD-3-Clause). Parts of werift are ported from libwebrtc (BSD-style with a patent grant).
- Both libraries have one maintainer. werift released 25 versions in the last year against 13, about twice as many, with a median gap of 5.5 days against 28, so pinning it exactly and reading each upgrade's diff costs more.

### Q5. Does werift work through TURN, as fidant.se's relay serves it?

Yes, over all three transports. `results/2026-12-06-turn.json`: a local coturn with the e2e stack's config (`coturnConfig` in `apps/e2e/src/stack/coturn.ts`), which differs from production's relay config: it drops the denials of loopback peers (127/8 and ::1) and adds `allow-loopback-peers`, so that loopback peers can use it, a secret made per run, credentials minted as the server mints them (`iceServersFor` in `apps/server/src/turn.ts`) and a self-signed certificate per run. 100 MiB per run, both sides with `iceTransportPolicy: "relay"` and one TURN URL. This user may not bind port 443, so TLS ran on a free port.

| Sender → receiver | TURN URL              | MiB/s            | Sender CPU | Receiver CPU |
| ----------------- | --------------------- | ---------------- | ---------: | -----------: |
| werift → werift   | `turn:` (UDP)         | 22.5 (21.6–25.0) |        4.0 |          3.8 |
| werift → Chromium | `turn:` (UDP)         | 23.2 (12.6–29.0) |        3.7 |          6.5 |
| werift → werift   | `turn:?transport=tcp` | 10.5 (6.8–12.4)  |        3.6 |          3.6 |
| werift → Chromium | `turn:?transport=tcp` | 18.0 (15.1–49.3) |        3.1 |          6.1 |
| werift → werift   | `turns:` (TLS)        | 26.9 (25.4–27.3) |        3.3 |          3.2 |
| werift → Chromium | `turns:` (TLS)        | 20.4 (18.7–23.4) |        3.8 |          7.4 |

- Every case connected relay to relay on IPv4, and every byte arrived. Chromium's stats named the protocol it used (`udp`, `tcp`, `tls`); werift's have no `relayProtocol`.
- The TCP runs met the highest load (15 to 25), so their spread says more about the machine than about TCP.
- **werift verifies the `turns:` certificate.** With no trust given to werift, werift to Chromium opened no channel in 30 s; with `turnTlsOptions.ca`, every run opened. werift calls `tls.connect({ ...turnTlsOptions, host, port })`, so Node checks the chain and the URL's host name, as a browser does.
- **The fallback works.** werift and Chromium connect on host candidates. werift then calls `setConfiguration` with the TURN server (UDP) and `iceTransportPolicy: "relay"`, then `restartIce` and a new offer. In all 3 runs werift's pair became relay to server-reflexive 65 to 284 ms after `restartIce`, it was `connected` again 10 to 15 ms later, and the same channel carried all 100 MiB.
- **But the fallback ran at 5.8 to 8.7 MiB/s** after the switch, about a third of the relay-to-relay runs. Load was high (19 to 26), but not much higher than in the TLS runs. It is unexplained.

## Blockers before a swap

### A. An offer waits for every STUN and TURN server

werift's `setLocalDescription()` resolves only when gathering ends, and peer.ts sends the offer when it resolves. With a dead TURN URL (a free port with nothing on it) before the live one, werift to werift through coturn connected through the live relay every time, but took 12.9 s, against 0.4 s with the live URL alone. The relay candidate came out through `onicecandidate` in 3 to 4 ms, but `setLocalDescription()` took 6.4 s, measured on one connection (the 12.9 s connect is about twice that), until the dead UDP allocation gave up.

fidant.se hands its relay as three URLs (`apps/server/relays.json`): `stun:` and `turn:` over UDP on 3478, and `turns:` on 443. On a network that drops UDP, every offer, and every restart's offer, would wait for both UDP servers to time out, about 5 to 6.4 s. That is the network the fallback to TURN over TLS exists for. A browser resolves at once and trickles.

What werift 0.29.3 offers, read in `lib/`:

- No option to skip the wait. `setLocalDescription` always awaits `gatherCandidates()` (`webrtc/src/peerConnection.js`), which awaits every ICE transport's `gather()` (`webrtc/src/secureTransportManager.js`). The ICE agent waits for every "primary" promise: every TURN allocation, and the STUN queries of the wildcard and default-route sockets (`ice/src/ice.js`, `ice/src/candidateGatherer.js`). Only server-reflexive queries on other interfaces trickle after it.
- The local description is set only after that await, so a wrapper can't hand peer.ts an offer early without building the SDP itself.
- `iceCandidatePoolSize` is in the configuration type, but nothing reads it, so gathering can't start before the offer.
- Two timeouts shorten the wait: `iceStunGatherTimeout` (server-reflexive, 5 s by default) and `iceTurnConnectTimeout` (TURN over TCP or TLS, 8 s by default). The UDP TURN allocation is bounded by the STUN transaction's retries, which no option reaches; it took 6.4 s.

So the fix is upstream (a trickle mode that resolves `setLocalDescription` at once, as a browser does), a patched werift, or lower timeouts as a stopgap. A stopgap of 1 to 2 s still delays every offer on such a network. None of these was tried.

### B. mediabunny and the second copy of werift load at runtime

Unbundled, the command would load 2.3 MB of a media library it never uses, from a second maintainer releasing every two days, and two copies of werift. The command's tarball bundles everything but node-datachannel (`apps/cli/scripts/tarball.ts`), and bundled, tree shaking keeps 3 KB of mediabunny. So a tarball that bundles werift too would install no package at all, and most of this goes away. What stays: mediabunny's code still enters the bundle, and its version is still in our lockfile, to be read on each upgrade. Upstream could split the polyfill from media, or export `RTCDtlsTransport` from the polyfill bundle.

### C. The fallback to TURN is slow, for no known reason

5.8 to 8.7 MiB/s after the fallback, against 20 to 27 MiB/s relay to relay. It may be the load, a congestion window carried across the restart, or the mixed pair (werift's relay to Chromium's server-reflexive address through the same coturn). A fallback is where the command most needs speed, so this needs an explanation before a swap.

### D. A restart stalls delivery for 200 ms to 1.4 s

In all 3 runs of Q3, delivery stalled for 206, 1414 and 205 ms starting 11 to 16 ms after `restartIce`. The load may inflate the size. Whether this matters is unmeasured: the page's own restart presumably stalls too, but that was not measured. Measure it on a quiet machine and in the swap's e2e, beside the page.

## Recommendation

Conditional go. werift does what FID-718 asks: it restarts ICE mid-transfer without dropping the channel, falls back to TURN by `setConfiguration` and `restartIce`, verifies the DTLS fingerprint and the TURN server's certificate, sends to Chromium at least as fast as node-datachannel, and removes the native addon per platform. All of it was measured on one loaded laptop over loopback, so the speeds are floors, and no real path was lost.

Swap only when all of these hold:

1. A decision record is accepted first. The swap replaces the command's DTLS implementation: libdatachannel's C++ for werift's hand-written JavaScript over `node:crypto`, with one maintainer and frequent releases. The record says how werift is pinned and how an upgrade is read.
2. Blocker A is fixed: neither an offer nor a restart's offer waits for a dead UDP server. Shown in `pnpm e2e:networks` on a network that drops UDP.
3. Blocker B is handled: the tarball's bundle loads no mediabunny and no second werift beyond what tree shaking keeps, checked by a load trace of the bundle.
4. Blocker C is explained, and the fallback runs near relay-to-relay speed.
5. Blocker D is measured: the restart's stall, on a quiet machine and in the e2e, next to the page's own.
6. The throughput bench, re-run on a quiet machine, still shows werift to Chromium at least as fast as node-datachannel.

If condition 2 can't be met upstream or with a small patch, the answer is no-go: a command that stalls 5 to 6 s on every offer on networks without UDP is worse than one that can't restart.

## Follow-ups

Issue titles, each with the line it carries. The ones about the command get the label `cli`.

- **Decide whether the command replaces node-datachannel with werift.** The decision record of condition 1, with these findings as context.
- **Send from the command with werift.** After the record: the tarball bundles werift and drops the per-platform native addon; `restarts` joins `COMMAND_CAPABILITIES` and `capability:restarts` leaves `apps/cli/src/parity.ts`; `docs/how-fidant-works.md` and the `/how/cli` text say what changes; e2e covers a restart and a fallback from the command, including a lost path in `pnpm e2e:networks`.
- **Stop werift's offer waiting for every STUN and TURN server.** Blocker A: an upstream trickle mode, a patch or lower timeouts, measured on a network that drops UDP.
- **Keep mediabunny and a second werift out of the command.** Blocker B: a load trace of the bundled command, and upstream a polyfill without media.
- **Re-run the werift throughput bench on a quiet machine.** Condition 6: the same four pairs at 100 MiB and 1 GiB, and the restart control, with the load average recorded per run.
- **Measure the stall at a werift restart.** Blocker D: the restart run on a quiet machine, and in e2e next to the page's own restart.
- **Find why werift sends slowly after falling back to TURN.** Blocker C: 5.8 to 8.7 MiB/s after the switch, against 20 to 27 relay to relay.
