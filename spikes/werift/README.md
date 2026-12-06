# werift spike (FID-718)

Throwaway code that answers FID-718: can werift (pure-TypeScript WebRTC,
`werift` 0.29.3) replace node-datachannel in the `fidant` command, so that the
command can restart ICE (`capability:restarts` in `apps/cli/src/parity.ts`).
Nothing here ships: `apps/cli` and `packages/` are unchanged, and the gap stays
open.

Results, answers and the recommendation: [findings.md](findings.md).

## Run it

Every script runs from the repository root, offline, on one machine. The
benches need Chromium once per machine; the TURN runs need coturn
(`turnserver`, `brew install coturn`).

```sh
pnpm --filter @fidant/spike-werift exec playwright install chromium  # once per machine
```

| Script    | What it does                                                                        | Command                                                                                                                                            |
| --------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test`    | The wrapper as peer.ts uses it, the fingerprint check and a restart. No browser.    | `pnpm --filter @fidant/spike-werift test`                                                                                                          |
| `bench`   | Throughput and CPU, werift or node-datachannel, to Node or Chromium.                | `pnpm --filter @fidant/spike-werift bench --impl werift\|ndc --peer node\|chromium --sizes 100,1024 --runs 3 --out results/<date>-throughput.json` |
| `restart` | An ICE restart in the middle of a transfer to Chromium. `--at 2` never restarts.    | `pnpm --filter @fidant/spike-werift restart --mib 1024 --runs 3 --out results/<date>-restart.json`                                                 |
| `turn`    | werift through a local coturn over UDP, TCP and TLS, and the fallback to TURN.      | `pnpm --filter @fidant/spike-werift turn --mib 100 --runs 3 --out results/<date>-turn.json`                                                        |
| `supply`  | What werift loads, bundles to, depends on and negotiates, next to node-datachannel. | `pnpm --filter @fidant/spike-werift supply --out results/<date>-supply.json`                                                                       |

- `pnpm check` at the root lints, typechecks and tests this package too. The
  tests run in under a second.
- `supply`: `--skip-npm` leaves out `npm view` (the only step that needs the
  registry), `--skip-chromium` the DTLS check and `--skip-turn` the coturn
  check. It records no addresses or credentials, and counts npm maintainers
  rather than naming them.
- `turn` writes coturn's log to `.runs/`, which is not committed.

## The code

- `src/rtc.ts`: `WeriftRTC`, werift's polyfill class shaped like
  `apps/cli/src/rtc.ts`'s `NodeRTC`, so `packages/transfer/src/peer.ts` takes
  it as `rtc`. Its comment lists the gaps it fills.
- `src/rtc.test.ts`: the tests.
- `src/bench.ts`, `src/receiver.ts` (the Node receiver, in a forked process)
  and `src/chromium.ts` (the receiver in headless Chromium, shared with the
  restart and TURN runs).
- `src/restart.ts`, `src/turn.ts`, `src/supply.ts`.
- `results/`: the raw results each script wrote.
