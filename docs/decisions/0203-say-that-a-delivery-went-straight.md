# 0203: Say that a delivery went straight between the two devices

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-304
- Features: send, request, relay, chat, cli

This record adds to 0181 (`0181-show-a-route-only-when-known.md`), which decides when a route is known, and to 0168 and 0201, which keep a card's height. Text only: nothing changes in how a file is sent, in what the server sees or in what counts as a leak.

## Context

A sender who allowed our relay couldn't easily tell that a delivery hadn't used it. The card said "Delivered through Anna's link" and, under it, "Direct connection", which is the same small line it shows while files move.

The route shown isn't enough to promise more. By 0181 a page can show a direct route for a transfer that ran partly on one it couldn't name.

## Options considered

Three mockups, in English and Swedish, on a phone and a computer:

| Option                                                                                             | For                                                      | Against                                                                                                 |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| A. The delivered sentence itself says it, with "It didn't go through our relay." under it (chosen) | Plain words, in the place people already read. No new UI | The visible sentence no longer names the link                                                           |
| B. A small picture of two devices with a line between them                                         | Seen at a glance                                         | Needs words beside it anyway, for screen readers and for what the picture means                         |
| C. A green label, "Sent directly"                                                                  | Short                                                    | Green beside a grey "Sent via our relay" reads as safe beside unsafe, but the relay can't open anything |

## Decision

1. **The words.** When all of a delivery is known to have gone directly:

   | Where                                    | English                                   | Swedish                               |
   | ---------------------------------------- | ----------------------------------------- | ------------------------------------- |
   | The sender's card, and the submit page's | Delivered straight to their device        | Levererat direkt till deras enhet     |
   | The receiving page, and a request's card | It came straight from the sender's device | Det kom direkt från avsändarens enhet |
   | Under each                               | It didn't go through our relay.           | Det gick inte via vårt relä.          |

   The receiving page also still says that each side could see the other's internet address.
2. **Only when it is known.** Every part of the transfer ran on a direct route that the page could name. If the relay carried a part, a part ran while the route was unknown, or an attempt that took a part ended before its route was read, the text stays as it was. On the sender's side an unknown part counts for the rest of the link, also when a later attempt starts over: the sender can't tell which attempt's part a recipient's tab kept, and saying less is the safe side.
3. **Who got it.** The card's title is the recipient's name or the channel, so the visible sentence doesn't repeat it. Screen readers hear "Delivered straight to their device, through Anna's link", in one piece and once: the line under it isn't announced. On the receiving page focus moves to the heading, which says that the download is complete, and the new sentence is read where it stands.
4. **The CLI says the same.** Without the menu, the end line is "Delivered straight to their device: the recipient's checksum matches. It didn't go through our relay.", and the menu's row is "delivered ✓ straight to their device, not through our relay". `fidant receive` and `fidant request` name no route, as before (0181).
5. **A group request's list of submissions names no route**, as before. Its card's activity log names each connection's.

## Consequences

- The sentence is a stronger claim than "Direct connection", and has the limits that 0181's Consequences list for the shown route. A hostile relay box can make a relayed route look direct, and so can the server and the relay together. A page misses a route used for less than 0.1 s.
- A page that reads an unknown route tries once more a second later, and nothing is said of that second. So a delivery can say straight although a route it couldn't name carried a part in the first second after the connection opened or moved, or in the last second before the end.
- "Delivered straight to their device" is 214 px wide in the page's font at the line's size and the Swedish text 204 px. The line has 256 px on a 320 px wide phone, so neither wraps and the card keeps its height (0168). Measured in Chromium and Firefox at 49 widths from 320 to 1280 px, in both languages, a delivered card is as tall as the same card while its link waits.
- On a page narrower than 640 px the link beside "It didn't go through our relay." says only "More" to the eye. Screen readers hear all of "More about how it works".
- Checks: `sender-state.test.ts` and `receiver-controller.test.ts` in `packages/transfer/src` for when it is said, `submit-status.test.ts`, `send-command.test.ts` and `menu-view.test.ts` for the words, and `delivery.spec.ts`, `relay.spec.ts`, `cli-send.spec.ts` and `cli-relay.spec.ts` in `apps/e2e/tests` for a direct and a relayed delivery.
