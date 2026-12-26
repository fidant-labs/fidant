# 0185: Take only the STUN servers the pages name

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-989
- Features: relay, cli

This record amends 0167 (`0167-sealed-relay-grant-on-known-hosts.md`) and 0181 (`0181-show-a-route-only-when-known.md`). Neither is superseded. Read the parts of them listed under "Replacements" with the text given there. It changes nothing in what counts as a leak (0001 and the records that amend it).

## Context

- Since 0167, a page and the CLI drop every `turn:` and `turns:` URL that fidant.se's pages don't name, but take any `stun:` URL from the signaling server. 0167 weighed only that such a server learns an address our server has already.
- A STUN server also decides what address a browser gives the other end. One that answers with the address of a forwarder puts that machine between the two ends. ICE then names a `srflx` pair, so both pages say "Direct connection" (0181), also when the sender refused the relay. The forwarder sees both IP addresses and the sizes and times of the encrypted traffic. It gets no key and no file content. This is read from the code and from how ICE works, and was not tried.
- `apps/server/relays.json` already lists `stun:sto.relay.fidant.se:3478`, and `STUN_URLS` in `FidantSignal` is the same URL.
- 0167 left `stun:` out for two reasons: with `[]` in `relays.json`, the way to turn the relay off, the list names no STUN server, and a page opened before a relay was added doesn't know the new relay's.
- Every CLI that reads `relays` from `/cli.json` takes any list of strings, and keeps `stun:` URLs whether they are listed or not. Older ones ignore the field. So `stun:` URLs in it break no released CLI. `/signals.json` doesn't change.

## Options considered

| Option                                                                                 | For                                                                             | Against                                                                                                            |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| A. Keep taking any `stun:` URL                                                         | Nothing to change.                                                              | A signaling server alone can put a machine in the route and have it shown as direct.                               |
| B. Drop every `stun:` URL the list doesn't name, always                                | One rule.                                                                       | With `[]`, nearly every transfer between two networks fails, the relay being off too.                              |
| C. As B, but a list that names no STUN server takes any, as before (chosen)            | Closes the gap whenever a relay is listed. `[]` still turns off only the relay. | The gap is open while the list is `[]`. Only a change to the pages can bring that about, not the signaling server. |
| D. As B, and the build adds a STUN URL from `apps/infra/src/config.ts` when it is `[]` | Closes the gap for `[]` too.                                                    | The web build then depends on the infra app, for a state fidant.se has not been in since 0167.                     |
| E. A list of STUN servers apart from `relays`                                          | Could name a STUN server that is no relay.                                      | We have none, and it is one more list to keep right.                                                               |

## Decision

Option C.

1. The web build puts every URL of `apps/server/relays.json` in its pages and in `/cli.json`'s `relays`, `stun:` too.
2. The signaling client drops every URL in `joined` that isn't in that list, character by character (`onlyNamed` in `packages/transfer/src/signaling-client.ts`). That holds for the pages and the CLI, as sender and as recipient.
3. When the list has no `stun:` URL, `stun:` URLs aren't checked. The same goes for a CLI that reads the `/cli.json` of a build from before this record.
4. When no server is left, the connection is built with none, as on a local stack without a relay. It then tries only the device's own addresses.
5. A build without a signaling list, and a CLI with `--signaling` or without `relays`, take what their server offers, as in 0167.

`MINIMUM_CLI`, the CLI's version and `FRAME_VERSION` stay as they are.

### Replacements

| Record                    | Where it says                                                                                                                                                       | Read                                                                                                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0167, Decision            | "Options C and H, for `turn:` and `turns:` URLs only."                                                                                                              | Options C and H.                                                                                                                                                                                                                                             |
| 0167, Decision 5          | "also takes the `turn:` and `turns:` URLs from `apps/server/relays.json`"                                                                                           | Also takes every URL from it, `stun:` too.                                                                                                                                                                                                                   |
| 0167, Decision 6          | "The signaling client drops every `turn:` and `turns:` URL in `joined` that isn't in that list, character by character, and sets `turn` to false when none is left" | It drops every URL that isn't in that list, except as point 3 here says, and sets `turn` to false when no `turn:` or `turns:` URL is left.                                                                                                                   |
| 0167, Decision 8          | "`stun:` URLs aren't checked."                                                                                                                                      | They are, unless the list names none, as with `[]`.                                                                                                                                                                                                          |
| 0167, Older peers         | "A direct route works as before, and a recipient that knows the relay can use its own address there."                                                               | The same while the server offers the STUN server of a relay that the page or the run knows. After that it has no STUN server, and a direct route between two networks can fail.                                                                              |
| 0167, Changing the relays | "An order that fails this costs such pages the relay, never a direct route."                                                                                        | It costs such pages the relay and its STUN server, so a direct route between two networks can fail too, until they reload. A page left open since before the new relay is in the same place once the old one is removed.                                     |
| 0167, Replacements, 0055  | "with `relays`, a list of `turn:` and `turns:` URLs"                                                                                                                | With `relays`, a list of `turn:`, `turns:` and `stun:` URLs.                                                                                                                                                                                                 |
| 0167, Consequences        | "The server can still name a `stun:` host, on every link and from the first attempt."                                                                               | It can only when the end has no list, or one that names no STUN server.                                                                                                                                                                                      |
| 0181, Consequences        | "It doesn't hold in the three cases below."                                                                                                                         | It doesn't hold in the three cases below, the first of them only when either end has no list, or one that names no STUN server (0185).                                                                                                                       |
| 0181, Consequences        | "A signaling server alone can name a STUN server of its own: the pages take any `stun:` URL from it, and check only the relays against their list (0167)."          | A signaling server alone can name a STUN server of its own only to such an end, because every other drops the STUN servers that the pages don't name. One such end is enough: it signals the forwarder's address, and the other end shows direct too (0185). |

## Consequences

- A signaling server that someone has broken into can't choose the STUN server of an end that has a list with one. It can still leave the servers out, which costs a transfer its route and nothing more.
- Whoever controls the relay box, its name in DNS or its address still can make a relayed route look direct. STUN over UDP has no certificate.
- While `relays.json` is `[]`, the gap is as it was before this record.
- A page opened before this record takes any STUN server until it is reloaded, and a CLI from before it does until it is upgraded. Every published CLI is from before it when this is written. A transfer with one of them has the gap at both ends: the other end shows a forwarded route as direct.
- A STUN server that moves has to be in the pages' list before the server hands it out, as a relay does. `STUN_URLS` is only used when the server has no relay list. If it then names a server that a non-empty list lacks, direct routes between networks fail.
- Checks: `signaling-client.test.ts` in `packages/transfer/src`, `apps/web/src/lib/signaling-list.test.ts`, `apps/cli/src/signaling.test.ts`, and the "pages from the edge function" test of `pnpm e2e:networks`, which puts a foreign relay and a foreign STUN server in each `joined` and connects directly through the named one.
