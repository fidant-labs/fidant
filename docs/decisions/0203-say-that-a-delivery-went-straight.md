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
2. **Only when it is known, for the whole link.** No attempt on the link took any of it over our relay, or over a route that was unknown or that the attempt ended before reading. That also holds when the delivery started over from the beginning since, because a person reads the card as being about the file, not about the last attempt. Otherwise the text stays as it was, and the line under it can still say "Direct connection" (0181). An attempt that carried nothing doesn't count:
   - The receiving side compares what it had before and after the attempt. An attempt whose last write hasn't ended when the next one starts counts too, because that write can take long or never end.
   - The sender's side counts an attempt from the moment the recipient takes the files, because it can't tell what arrived. It also can't tell which attempt a later one continues: a third can continue the part that another tab kept from the first.
   - Remove on the submit page takes the request's link off the list, and Submit adds it again. The sender's side remembers the link's attempts across that.
3. **Who got it.** The card's title is the recipient's name or the channel, so the visible sentence doesn't repeat it. Screen readers hear "Delivered straight to their device, through Anna's link", in one piece and once: the line under it isn't announced. On the receiving page focus moves to the heading, which says that the download is complete, and the new sentence is read where it stands.
4. **The CLI says the same.** Without the menu, the end line is "Delivered straight to their device: the recipient's checksum matches. It didn't go through our relay.", and the menu's row is "delivered ✓ straight to their device, not through our relay". `fidant receive` and `fidant request` name no route, as before (0181), so they don't say it either (`OTHER_GAPS` in `apps/cli/src/parity.ts`).
5. **A group request's list of submissions names no route**, as before. Its card's activity log names each connection's.
6. **One more read at the end.** When the receipt arrives, the sender's side reads the route once more before it says anything, so a move just before the end counts. That is one `getStats` call with no second try: in 100 calls while data moved between two connections on one Mac, it took at most 0.2 ms in Chromium and 34 ms in Firefox, where the middle one was under 1 ms. If our relay turns out to be the route although the sender refused it, the delivery stands, because everything has arrived. It stands too when the connection is lost during the read, so a delivery is never shown as interrupted once its receipt has arrived. The wait for the route ends after 3 s. When the read gives nothing, the card keeps the route it showed and doesn't say straight.
7. **The link under the sentence stays the same element** on the sender's cards and on a request's page when the delivery lands, so keyboard focus on it isn't lost. On a plain receive page the line moves, and focus goes to the heading.

## Consequences

- The sentence is a stronger claim than "Direct connection", and has the limits that 0181's Consequences list for the shown route. A hostile relay box can make a relayed route look direct, and so can the server and the relay together. A page misses a route used for less than 0.1 s.
- A page that reads an unknown route tries once more about a second later, and nothing is said of the time between. A newer read takes the place of one that still waits, so while the route keeps moving that can last longer than a second. A delivery can therefore say straight although a route it couldn't name carried a part for a moment after the connection opened or moved.
- The sender's side misses a move to the relay and back while connected: on a page one shorter than 0.1 s, and in the CLI any, because its library reports no change of route then. The receiving page has no read at the end, so it also misses a move in the last 0.1 s.
- The two ends can disagree. For a few seconds they can, because each browser moves and reads at its own time (0181). They can for good when only one of them saw our relay or an unknown route, or when the recipient's page was reloaded or the link opened in another tab, because a tab knows only its own attempts since it was loaded. Then the recipient's page can say straight about a link whose sender knows better and says less.
- "Delivered straight to their device" is 214 px wide in the page's font at the line's size and the Swedish text 204 px. The line has 256 px on a 320 px wide phone, so neither wraps and the card keeps its height (0168). Measured at the default text size in Chromium and Firefox at 81 widths from 320 to 1280 px, in both languages, a delivered card is as tall as the same card while its link waits. With the text at 200 % the line under the sentence wraps, to three lines at most, and the card grows by up to 60 px; the line isn't cut off.
- On a page narrower than 420 px the link beside "It didn't go through our relay." says only "More" to the eye, because the whole line doesn't fit. Screen readers hear all of "More about how it works".
- Checks: `sender-state.test.ts` and `receiver-controller.test.ts` in `packages/transfer/src` for when it is said, `sender-controller.test.ts` there for the read at the receipt and a link added again, `send-command.test.ts` and `menu-view.test.ts` for the words, and `delivery.spec.ts`, `request.spec.ts`, `relay.spec.ts`, `cli-send.spec.ts` and `cli-relay.spec.ts` in `apps/e2e/tests` for a direct and a relayed delivery; the first two also check that focus stays on the link.
