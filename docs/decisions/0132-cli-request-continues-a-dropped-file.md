# 0132: fidant request continues a dropped file

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-753
- Features: request, recovery, cli

This record amends 0050 (`0050-command-recovers-on-a-new-attempt.md`), 0106 (`0106-cli-request.md`), 0125 (`0125-group-pairing-time-limit.md`), 0126 (`0126-cli-request-safety-number.md`) and 0128 (`0128-cli-group-request.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-753's merge. It changes nothing in what counts as a leak (see "Consequences").

## Context

- When the connection drops while `fidant request` receives a file, the run ends with exit 1 and the part that arrived is removed (0106). The link is dead, so the requester needs a new run and the sender a new link. The request page continues such a file.
- `receiveFile` (`packages/transfer/src/receive-file.ts`) can already continue a file. After a lost connection its error carries what arrived, as `resumable`: META, the running checksum and the open sink. Given to the next attempt, and if that attempt's META is the same, ACCEPT names the offset and only the rest is sent. `apps/cli/src/receiver.ts` drops that part.
- Both senders can serve a new attempt:
  - `fidant submit` refuses the old attempt with `turn` when its own connection closes, and hosts the link again (0050).
  - The submit page keeps the transfer as `receiving` until its browser reports that the connection failed. Then it refuses the old attempt with `drop` and waits again. Until then it answers a new attempt ID with `busy` (`packages/transfer/src/sender-state.ts`). The CLI meets that `busy` after `joined`, and today ends the run on it as a server problem.
  - Each makes its key pair once, per run or page load, so a later attempt brings the same key and passes the pin (0107).
- The server frees the link at once when the CLI closes its socket with 1000. After a refusal the same socket may send the same `join` again. The server pairs a link at most 10 times in a 30 s window (`apps/server/src/signaling.ts`).
- `node-datachannel` has no ICE restart, and refuses the `restart-offer` that a sender's page would recover with (0106).
- Measured on 2026-12-10 with `node-datachannel` 0.33.7 on macOS, between two of its own peers through a UDP forwarder on the same machine that we cut. Four connections ran at the same time, in one run of the script:
  - Two connections with data in flight closed 16.6 to 16.8 s after the cut, on both sides. An idle one closed after 28 s. None reported `disconnected` or `failed` first. Both sides of the busy ones had data to send. A real recipient sends little, so its own time may be anywhere up to the idle one.
  - After a cut of 8 s, the fourth went on over the same connection.

## Options considered

### How the file continues

| Option                                                                           | For                                                                              | Against                                                                                               |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| A. An ICE restart                                                                | What two pages do (0031): same connection, same attempt.                         | `node-datachannel` can't. It needs native work, and FID-718 is parked.                                |
| B. The same `join` again, as 0031's recipient does                               | No new attempt ID. `fidant submit` answers it with `turn`.                       | A page answers it with a `restart-offer`, which the CLI can't take.                                   |
| C. A new attempt, which waits out the page's `busy`                              | Uses only what both senders and the server already do, so released senders work. | A page holds the old connection until its browser gives up on it, so the file stands still meanwhile. |
| D. C, and a second sealed `commit` first, which the page refuses as a bad signal | The page lets go of the old connection at once.                                  | Uses a protocol error as a signal. It also works only while the old attempt's socket is open.         |

### How long it tries

| Option                                             | For                                                                                                              | Against                                                               |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| E. A count of attempts, as the page's 4 (0050)     | The same rule as the page.                                                                                       | A page that answers `busy` every 5 s would use up 4 attempts in 20 s. |
| F. 2 minutes from each drop until new bytes arrive | `fidant submit` also waits 2 minutes by default, so neither side waits long for one that gave up. Needs no flag. | An outage of more than 2 minutes ends the run.                        |
| G. `--wait` again                                  | The requester chooses.                                                                                           | It bounds the wait for a person to submit, which can be hours.        |

## Decision

Options C and F. After the accept, a lost connection starts a new attempt on the same link, and the file continues from what arrived. Points 1 to 8 are about a run without `--group`.

1. **A new attempt.** Once the run has accepted an offer, a lost connection doesn't end it. The CLI closes the old connection, keeps the part, and joins again with `wait`: a new socket, a new attempt ID and a new connection. It never sends a repeated `join` of 0031. These count as a lost connection: the connection closing or failing, a `refused` with `turn` or `drop`, and a new attempt that doesn't connect. `host-gone` alone changes nothing while the connection is open. After a drop it doesn't end the run either, since the sender may come back.
2. **Pace.** An attempt whose channel had opened is followed at once, and one that never opened after 5 s. A `busy`, from the server or the sender, sends the same `join` again on the same socket after 5 s.
3. **The limit.** From a drop, the CLI tries for 2 minutes. New bytes of the file stop that clock, its padding included, and so does the end of the file. A connection that opens without bringing any doesn't. The next drop starts a full 2 minutes, and the number of drops has no limit. When the clock runs out, the run ends as a lost connection does today: exit 1, the same line, and no file. There is no flag for it, and `--wait` stays off after the accept.
4. **What continues.** Every attempt sends FORM and waits for META. If META is the same in every field, the CLI sends ACCEPT with the offset it has and asks nothing. If it differs, the CLI removes the part and takes the new offer from the start, since it comes from the pinned key. The checksum always covers the whole file.
5. **What still ends the run.** Everything that ends it today but a lost connection: wrong data or checksum, a failed write, another version, a signal, a key that doesn't work, and another sender's key ("Another sender connected to this request"). So does a sender that refuses the link as `used` or `unknown`, with the line for a lost connection. A connection lost after END but before the receipt ends it too, because nothing is left to continue. Every such end removes the file and joins no more.
6. **What the requester sees.** stderr says once per drop that the connection dropped and how long the CLI tries, and once that the file continues. The fingerprint and the file's name aren't repeated for a file that continues, and progress never goes back. stdout is the same as without a drop.
7. **The safety number.** A new connection has a new number, but the key is the one the requester already matched, so `--check` asks nothing (0126 point 7).
8. **A drop before the offer.** A connection whose channel had opened and that drops before the CLI accepted an offer waits again on the same link, as after `host-gone`. Nothing has arrived, so it has no 2-minute limit: `--wait` bounds it. From then on a `busy` is retried as in point 2, because the sender may still hold the old connection. With `--check`, a sender whose number wasn't confirmed is asked about again (0126 point 9). A connection that never opens before the accept still ends the run.
9. **`--group`.** Nothing changes. A drop ends only that submission, and the part is removed (0108 point 3, 0128 point 5).
10. **Versions.** No message, frame, field, server or `packages/transfer` change. `apps/cli` gets a new minor version, and `MINIMUM_CLI` stays 0.14.0. The FID-753 gap in `OTHER_GAPS` in `apps/cli/src/parity.ts` goes, and what stays with `--group` is listed instead.

### Replacements

Those of 0106 are for a run without `--group`. With it, 0128's replacements hold.

| Record | Where it says                                                                                                                                                             | Read                                                                                                                                                                                                                   |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0050   | "The recipient's page": on `refused` with `turn` once its channel is open, the page joins again, at most `MAX_TURN_RESTARTS` (4) times per click                          | The same for the page. `fidant request` does so too once it has accepted an offer, and also on `drop` and when its own connection closes. Its limit is 2 minutes without new bytes, not a count (0132 points 1 and 3). |
| 0106   | "Decision": it "ends the run on a lost connection"                                                                                                                        | Only a connection that never opened before the accept, or one that brought no new bytes within 2 minutes of a drop after it, ends the run (0132 points 3 and 8).                                                       |
| 0106   | "stderr": the list of status lines                                                                                                                                        | Also one line when the connection drops and one when the file continues (0132 point 6).                                                                                                                                |
| 0106   | "Waiting": "then the page's 30 s", "`busy` joins again after 5 s", and "a socket that drops while it waits and `host-gone` before the file starts arriving park it again" | The same. After the accept, the 30 s end only the attempt. After a drop, a `busy` from the sender joins again too. A channel that opened and dropped before the accept parks the run again (0132 points 1, 2 and 8).   |
| 0106   | "The relay": "A `refused` with `turn` before the channel opens starts a new attempt"                                                                                      | The same, and after the accept it does so once the channel is open too (0132 point 1).                                                                                                                                 |
| 0106   | "The relay": a `restart-offer` "ends the run with exit 1, as a lost connection does"                                                                                      | The same before the accept. After it, it ends only the attempt (0132 point 1). A sender's page sends one only on a stall before the channel opens, since the CLI never repeats its `join`.                             |
| 0106   | "No partial file": "a lost connection" "closes it and removes it"                                                                                                         | A lost connection keeps the open file for up to 2 minutes. Every end of the run but a checked file still removes it (0132 points 3 and 5).                                                                             |
| 0106   | "Exit codes": 1 covers "a lost connection"                                                                                                                                | The same, once the run gave up on it (0132 points 3 and 8).                                                                                                                                                            |
| 0106   | "Consequences": "A lost connection ends the run, and the file is removed", and "continuing a dropped transfer (FID-753)" among the gaps                                   | FID-753 closes this gap, except with `--group`. FID-718 still tracks an ICE restart.                                                                                                                                   |
| 0125   | Point 7: in `fidant request`, "the wait for our relay keeps having no deadline"                                                                                           | The same before the accept. After a drop, the 2 minutes bound that wait too (0132 point 3).                                                                                                                            |
| 0126   | Point 9: "A connection that drops while the server doesn't say that the sender left still ends the run with exit 1, as today (FID-753)"                                   | It waits again on the same link too (0132 point 8).                                                                                                                                                                    |
| 0128   | "Consequences": "A file still can't be continued after a dropped connection (FID-753)"                                                                                    | Only with `--group` (0132 point 9).                                                                                                                                                                                    |

0107's pin and 0126 point 7 hold as they are. Until now the run ended before a second connection could meet the pin after the accept.

## Consequences

- A short loss of network costs a pause instead of a new link, and a large file doesn't start over. Both `fidant submit` and the submit page work, released CLIs included.
- A group's submission stays unresumed. Its receiver handles one pairing, and another one already waits on the link. A sender that comes back pairs with that one, which doesn't hold the part, and senders are told apart only by keys that live for one submission (0108 point 3). A submission is at most 32 MiB, so sending it again costs little.
- The pause is longer than the outage. The CLI notices a drop only when its own connection closes, and a page then answers `busy` until its browser gives up too.
- A sender who quits in the middle looks like one who lost the network, so the requester waits 2 minutes for the exit. Ctrl-C ends it at once.
- A sender who reloads the submit page or runs `fidant submit` again has a new key, so the run ends as "Another sender connected to this request". Anyone with the link who connects during the wait ends it the same way. They get no file and no answer, and the sender submits on a new link.
- A pinned sender that drops again and again with a little new data each time can keep a run going. Without `--group`, a sender that stalls after the accept already could (0125 point 7).
- A new connection can take our relay when the direct route is gone, if the sender allows it. An ICE restart between two pages never adds it (0031).
- The unfinished file stays in the folder, readable only by its owner, for up to 2 minutes longer. A run that is killed outright leaves it there, as today.
- The leak model doesn't change: the part stays in the folder and in the CLI's memory, where 0106 puts it. The server sees new `join`s on a link it knows and logs the same kinds of lines, more of them. They tell it that the transfer dropped and continued.
- Not measured: when a browser reports `failed` after a route drops, and so how long a page answers `busy`. If that takes longer than the 2 minutes, the file isn't continued. The times under "Context" come from one run on one macOS machine, not from Linux, Windows, a real network or a connection over the relay.
- The pull request updates `docs/how-fidant-works.md`, `docs/features.md` and the `/how/cli` text. `docs/invariant-exceptions.md` doesn't change.
