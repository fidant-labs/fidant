# 0177: An activity log on each link's card

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-896
- Features: send, request

This record amends no other. Nothing changes in how a file is sent, in any message or server log field, or in what counts as a leak.

## Context

A link's card on the send page and on the Request a file page shows only the link's status now, and each new status replaces the last. When someone opens a link, fails to connect and then succeeds, the first try leaves no sign on the card. The cards also have to keep their height, so that nothing under them moves (0168).

## Options considered

Where the log shows, tried as a mockup on 2026-12-23:

| Option                                                                  | For                                         | Against                                                           |
| ----------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------- |
| A. The last three lines on the card, the rest in a dialog               | An earlier failed try shows without a press | Every card gets 68 px taller, and a new link's has two empty rows |
| B. An "Activity (n)" button on the card, all of it in a dialog (chosen) | The card is as tall as before               | An earlier failed try shows on the card only as a higher number   |

Whose line it is on a group request's card, where several senders can be connected at once:

| Option                                                  | For                                                             | Against                                                                                                              |
| ------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| A. The sender's typed name                              | Says who                                                        | It comes only with the submission, isn't checked, and would put names in the log                                     |
| B. A number for each connection                         | Nothing to keep                                                 | The submit page connects once to read the form and again to submit, so one person gets two                           |
| C. A number for each sender, by its public key (chosen) | A sender who connects again from the same page keeps its number | The card keeps the public key of each sender that opened the link, and reopening the request link makes a new number |

## Decision

1. **The button** says how many lines the log has. It sits at the end of the name's line, and under a name that leaves it no room over the end of the link's row, so it never makes a card taller while the card shows its link in one row. Once the row under the name can't be covered, such as when a request is done and its link is gone, a button that doesn't fit beside the name gets a row of 24 px.
2. **The dialog** lists every line, oldest first, with hours, minutes and seconds, and the date where a new day starts. Closing it puts focus back on the button. The safety number's dialog can open on top of it, and focus then comes back to the log.
3. **A line for each thing that happened:** the link was created or opened, couldn't connect, was allowed our relay, connected and how, the safety number's answer, sending or receiving started or was interrupted, and the ways a link ends, among them a group request that is stopped or full. Progress gets none, and neither does waiting again, which always comes with the failure before it. The "Connected" line comes when the channel opens and names the route once the browser says which it is, up to a second later, so a connection that ended first still shows that it connected. A receive page reports each of its connections apart, so a sender's two connections at once don't mix. When our relay was allowed, the other page joins again by itself within 10 seconds, which is no new opening. The request page also knows that join by the sender's key; the send page gets no key, so it takes any join in that time for it.
4. **Screen readers** hear the card's status sentence, a live region already, while the dialog is closed. The open dialog makes the card inert, so its list is a live region of its own (`role="log"`) and each new line is read there.
5. **The log is only in the page's memory,** with event names, times and sender numbers, never a name, address, link or file name. It holds the newest 500 lines, because anyone with a link can open it over and over. It goes with its card, and with "Clear it" (0171).
6. **The button and the dialog are part of the send page's and the Request a file page's own code,** and their text is in the transfer pages' text. Loading them later, on Continue, would tell the CDN that the visitor got that far.

## Consequences

- A person who submits to a request link shows as two connections: the submit page reads the form, lets go of the link and connects again on Submit.
- Checked by hand on 2026-12-26 in Chromium: a heap query for log lines found 5 on the send page and 5 on the request page after a delivery, and none after "Clear it".
- `apps/e2e/tests/activity.spec.ts` checks the send card's height at 320, 390 and 1280 px in both languages, a failed try listed before the one that worked, focus, a group request's lines in order with a sender that Stop cuts, and that no press fetches a script.
- The CLI's menu has no such log. It shows what happens to a send, not how it is sent, so it isn't a parity gap.
