# 0211: Say that a download stands still

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-1018
- Features: recovery

This record amends 0031, 0033, 0039 and 0050. Read them with the replacements under Decision.

## Context

0031 let a transfer stand still while its route is recovered, with no text about it, because that state "lasts at most 30 s". On 2026-12-26 the test "a public address that changes mid-transfer" failed in CI: both pages had exchanged the restart's offer, answer and candidates about 8 s after the change, no page gave up at the 30 s deadline, and the file still hadn't arrived 50 s later. The test's own waits show that at least one more piece had arrived, so the transfer went on and then stood still again. That run kept no recording of the packets between the two browsers, so which packets it lost is not known.

### What holds the file back

Chromium's SCTP stack (dcSCTP, in libwebrtc), not our code, the route that ICE picked or DTLS. Read from its source on WebRTC's `main` on 2026-12-26, and seen in the suite's Chromium 161 by logging every SCTP packet on both sides:

- While the route is gone, it sends one packet again after 0.4, 0.8, 1.6 and then every 3 s. 3 s is a cap that libwebrtc sets (`kMaxTimerBackoffDuration` in `dcsctp_transport.cc`), so the file goes on at most about 3 s after the route is back.
- When the route is back, the first acknowledgement can cover a packet that was sent just before the drop and never sent again. The browser takes the whole outage for a round trip, and its timeout for a lost packet (RTO, RFC 9260 section 6.3.1) grows from 0.4 s to more than the outage: 10 to 14 s after outages of 9 to 12 s. The 3 s cap doesn't hold for it, because `GetBackoffDuration` in `timer.cc` applies the cap only once the timer has run out at least once.
- The next round trips bring the timeout down below 3 s again within 0.5 to 1.7 s. If in that time the browser loses packets in a way that only the timer can notice, it waits the whole timeout. That wait can then count as a round trip in turn, so a second loss waits longer still.

### What was measured

On 2026-12-26, with the `lossy` link of the test (2 % loss each way, 80 ± 20 ms, 4 Mbit/s):

| Runs          | What was done                                                         | Result                                                                                                                                                                               |
| ------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 14            | No loss added once the route was back                                 | The file went on when the route was back and didn't stand still again. The 11 with a packet log stood still for 8.7 to 12.1 s, and in 8 of them the timeout then grew to 10 to 14 s. |
| 10            | All packets dropped for 1 s while the route was still the first one   | 1.1 to 1.4 s without data.                                                                                                                                                           |
| 5 of those 10 | The same again 0.25 s after the first large packet to the new address | 8.2 to 13.9 s without data, in all five. In three the timeout then grew to 18 to 25 s.                                                                                               |

5 of the 14 runs are also among the 10, so there were 19 runs in all.

A model of dcSCTP's rules, run 2,500 to 3,000 times per loss rate, gives how often a transfer stands still for more than 8 s again after a 12 s outage: about 2.7 % at the test's 2 % loss, 1.5 % at 1 %, 0.6 % at 0.5 % and 0.1 % at 0.1 %. It sent about 1.1 MB at 2 % and 1.8 MB at the lower rates, at 4 Mbit/s for 1 % and 2 % and at 1.5 Mbit/s for less, so that the outage fell inside the transfer. So the test's link makes it about 5 to 25 times likelier than a slower link that loses 0.1 to 0.5 %. In the model about 0.1 to 0.2 % of the test's runs took more than the 45 s that the test leaves after the route is back. The model is ours, not libwebrtc's code.

### What a person saw

The recipient's page kept "Downloading…", the progress and the last "About 10 seconds left", which was no longer true. The sender's page kept the last percentage, which was.

## Options considered

| Option                                                                                                       | For                                                                         | Against                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Leave the page as it is                                                                                   | Nothing to build.                                                           | It keeps saying how long is left while nothing arrives.                                                                                                     |
| B. The recipient's page says that nothing new has arrived and that it still tries, in place of the time left | True whatever holds the file back, and needs no signal from the connection. | One more text in two languages.                                                                                                                             |
| C. A "Reconnecting…" text while the route is recovered (the option 0031 turned down)                         | Names the cause.                                                            | Wrong during the later wait: the connection is up then.                                                                                                     |
| D. End a connection that carries nothing for a while, and continue on a new attempt                          | Could cut the longest waits.                                                | Ends transfers that would have gone on by themselves, asks for a new safety number on links that have one, and the new attempt goes over the same bad link. |
| E. Change the browser's timer                                                                                | Removes the wait.                                                           | No web API sets it. It is a change in libwebrtc, which we can report.                                                                                       |

## Decision

B. When a download has begun and then stands still for 5 s before its last byte, the recipient's page shows "Nothing new for a while. Still trying." where the time left was. The next piece ends it, and the time left is worked out anew from the pieces after it. It says so during the outage and during a later wait alike. A screen reader is told of the first standstill of a download only, because on a slow link every piece ends one.

A stall before the first piece shows no text: the recipient may still be choosing where to save, and the first piece is what tells the page that a link holds one secret (0111). One secret shows no progress after that, so it never gets the text. A link with several secrets shows its progress as a file does, so it can get the text, which is true there too. The sender's page and the CLI show no time left, so they stay as they are.

The two tests that drop a page's route mid-transfer turn the link's random loss off once the route is gone (`stopLoss()`). They check that the transfer is recovered, not how Chromium times its retries, and a longer timeout would only have made the failure rarer. The CLI's two route cut tests keep the loss, because they go on over a new connection, whose timer starts afresh.

### Replacements

| Where                                     | Says                                                                               | Read                                                                                                                 |
| ----------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 0031, Options                             | "Not built; the progress stops and then goes on."                                  | The page still names no reconnection. It says when nothing new has arrived for 5 s (0211).                           |
| 0031, What stays                          | "The pages show no new text. Progress stops during the drop and goes on after it." | The same, but the recipient's page says so once a download that has begun has stood still for 5 s.                   |
| 0033                                      | "No new page text."                                                                | The recipient's page shows 0211's text while a download stands still.                                                |
| 0039                                      | "The pages show no new text."                                                      | The same.                                                                                                            |
| 0050, its replacement for 0031's sentence | "The same between two pages."                                                      | Between two pages, as 0031 with the replacement above. What follows on the `fidant` command and "Connecting…" stays. |

## Consequences

- A recipient learns that the page still tries. A person can't tell from it whether the route is gone or the browser waits.
- On a link that takes more than 5 s for one piece of 48 KiB, less than about 80 kbit/s, the text shows between the pieces, and no time left.
- The drawing of the file on its way keeps moving while the download stands still.
- The longest waits remain until libwebrtc changes. A fix there is to apply the cap to the first timeout too: in the model it leaves no wait over 7 s.
