# 0170: A straight failed, measured in a browser

- Status: Accepted
- Date: 2026-12-23
- Linear: FID-512
- Features: recovery, relay

This record amends 0039 (`0039-straight-to-failed-recovery.md`) and 0031 (`0031-ice-restart-recovery.md`), which stay Accepted. Read them with the replacements at the end of this record.

## Context

- 0039 recovers a recipient whose connection goes from `connected` straight to `failed`, with no `disconnected` between. That browsers do this came from reading libwebrtc's source. No browser had shown it.
- FID-512 asks for a test in the networks suite that resets only the recipient's connection to the relay during a relayed transfer.
- The first 13 runs reset it about a second after it connected, and none went straight to `failed`: each reported `disconnected`. So when to reset it became a question too.

## Options considered

| Question      | Option                                                                      | For                                                                                     | Against                                                                             |
| ------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| How to reset  | `ss -K` in the recipient's network namespace                                | One command, nothing to undo                                                            | Docker Desktop's kernel is built without `CONFIG_INET_DIAG_DESTROY`, which it needs |
|               | Restart coturn                                                              | Real                                                                                    | Resets the sender's connections too, and the server counts the relay down           |
|               | Answer the open connections' next packet with a reset, in router-b (chosen) | Only the recipient hears it. Rules by source port let the restart's new connections out | Each connection is reset when it next sends, not all in the same instant            |
| When to reset | As soon as bytes have arrived                                               | Fast                                                                                    | Gives `disconnected`                                                                |
|               | Once ICE lists no candidate pair but the relay's (chosen)                   | Gives `failed`. The test waits for the cause, not for a number of seconds               | About 17 s of real time in each run                                                 |

## Decision

"the recipient's relay connection reset mid-transfer" in `apps/e2e/tests/networks.spec.ts` (`pnpm e2e:networks`, tag `@recovery`) sends 1 MiB to a recipient that can use only TCP 443. It presses Download once ICE lists only relay pairs, and resets the recipient's TLS connections to coturn once bytes have arrived. It passes only if the first state after `connected` is `failed`, the recipient sent the same `join` again, both pages got a new ICE password on the same `RTCPeerConnection`, and the file arrives with a matching SHA-256. The app is unchanged.

### What was measured

On 2026-12-23, with the suite's Chromium on both pages, the sender behind a cone NAT and the recipient able to use only TCP 443. States are `connectionState`, which is what the page acts on. The link ran at 4 Mbit/s in the first 24 runs and at 2 Mbit/s in the 12 of the finished test.

| Age of the connection at its first change after the reset | Runs | First state after `connected` |
| --------------------------------------------------------- | ---- | ----------------------------- |
| 0.8 to 11.1 s                                             | 18   | `disconnected` in all         |
| 16.6 to 46 s                                              | 18   | `failed` in all               |

- **Every run recovered**: the recipient's page verified the file.
- **The age matters because of the direct candidate pairs.** They can't work on this network and never got an answer. The browser's statistics were read just before the reset in 11 runs. The 5 up to 11.1 s old still listed direct pairs as in progress; the 6 at 20 s or more listed only relay pairs. That fits 0039's reading of libwebrtc: a pair counts as active until it times out after about 15 s, and `failed` needs every pair gone. That this is the cause is our inference.
- **After the straight `failed`,** timed in the 12 runs of the finished test: the sender's first `restart-offer` was applied 18 to 104 ms later, and the recipient was `connected` again 331 to 689 ms later. The sender's page never left `connected`.
- **The recipient asked twice in each of those 12 runs.** 3 to 13 ms after the first `restart-offer` was applied, its state went from `failed` to `disconnected`, and the page asked again, as 0039 says it does for a later change of state. So one reset made three `join`s in all and two ICE restarts.
- **The restart made new relay allocations.** The recipient ended on a relay address over TLS, and its earlier TLS connections had been reset.
- In these runs the recipient's Chromium held two TLS connections to coturn, and the test resets both. `iceConnectionState`, which the page doesn't use, said `disconnected` where `connectionState` said `failed`.

### Not measured

- A reset of only one of the two TLS connections.
- The other ways to a straight `failed` that 0039 lists: a TURN error, a closed ICE-TCP pair, a stalled network thread and a DTLS failure.
- Firefox and WebKit.

## Consequences

- 0039's rule has a browser run behind it. With the rule turned off, the test fails: the recipient never sends a second `join`.
- A relay connection that breaks in about its first 15 s can report `disconnected` instead. 0031's rule covers that, and those runs recovered too.
- A straight `failed` takes two of the link's 10 pairings per 30 s, not one. Asking once would do, but the second ask did no harm in any run, so the page keeps it.
- The recovery part of the networks suite takes about 35 s longer.

### Replacements to 0039

| Where it says                                                                                                                                                                             | Read                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What this relies on outside our code: "Not run in a browser."                                                                                                                             | Run in Chromium for a TURN-over-TLS connection that is reset (0170). The rest was not run in a browser.                                                                           |
| Tests: "No browser test. FID-512 is to add one to the networks suite (`pnpm e2e:networks`) that resets the recipient's TURN-over-TLS connection mid-transfer."                            | "the recipient's relay connection reset mid-transfer" in the networks suite (`pnpm e2e:networks`) resets the recipient's TURN-over-TLS connections mid-transfer (0170).           |
| Replacements to 0031, "When a browser reports `failed`": "Nothing in this repository measures it in a browser. FID-512 is to."                                                            | 0170 measured the straight `failed` in Chromium, for a reset TURN-over-TLS connection older than about 15 s. Nothing measures the `failed` that follows a normal loss of consent. |
| Consequences: "When a browser goes straight to `failed` rests on reading libwebrtc's source, not on a run in a browser. FID-512 is to test the TURN-over-TLS case in the networks suite." | 0170 measured the TURN-over-TLS case in Chromium. The other cases rest on reading libwebrtc's source.                                                                             |

### Replacements to 0031

| Where it says                                                                                                                       | Read                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Not measured or exercised: "**A recovery on a relayed connection, and whether a browser makes new TURN allocations in a restart.**" | **A recovery on a relayed connection more than 5 minutes old.** 0170 measured one up to 46 s old: Chromium makes new TURN allocations in the restart. The rest of the item stands. |
