# 0124: Hold a delivered group pairing until its sender lets go

- Status: Proposed
- Date: 2026-12-09
- Linear: FID-803
- Features: request, signaling

## Context

- Several senders host one group link at once. The requester's card keeps one parked `join` with `group` beside up to 4 pairings, each on its own socket (0118 points 2 to 4).
- Both senders already let go of the link at the receipt. The submit page closes its controller once a group's submission gets a matching RECEIPT (0108 point 5, `apps/web/src/send/SendPage.tsx`), and `fidant submit` ends its run, which closes its socket (`apps/cli/src/send.ts`).
- The card lets go earlier: it closes the pairing's socket as soon as it has sent RECEIPT (`finish` and `release` in `apps/web/src/receive/ReceivePage.tsx`). So the server usually sees the guest leave before the sender does.
- The server then gives the parked join to the sender that just delivered: `disconnect` in `apps/server/src/signaling.ts` runs `leave` and then `pairParked`. That sender is closing and sends no key, so the card's new attempt ends unpaired, and parks again only after 5 s (`BUSY_RETRY_MS`, 0118 point 4).
- Until then no group join is parked. A new sender that comes while another still hosts the link gets `already-hosted` and hosts again 5 s later (`REHOST_AFTER_MS`). One that comes when nobody hosts it hosts at once, but waits for the card to park.
- With 4 senders paired, nothing is parked when one delivers. The card parks once that pairing has ended, and `join()` picks the same freed host, with the same result.

## Options considered

For each option: who waits for whom, and what it costs.

### A. Senders stop hosting at delivery

The issue's first option: a sender lets go of the link once its submission is delivered.

| For                                          | Against                                                                                                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No server change, and no change to the card. | Both senders do it already, and lose the race above. They can't let go sooner: before RECEIPT they don't know that the submission was delivered, and would let go of one that wasn't. |

### B. The server doesn't pair a group join with a host whose guest just left

The issue's second option: a freed host gets no parked join for a moment.

| For                                                               | Against                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One place to change, and neither the card nor the senders change. | The server can't tell a delivery from any other leave. So it needs a timed grace per host, which `pairParked`, `extraKey` and `join` must all respect. The grace also delays a sender whose recipient dropped or declined, and which wants the next join. |

### C. The card keeps the delivered pairing's socket until the sender lets go

After RECEIPT, the card keeps that pairing's socket open until the server says that the sender is gone. The card counts the pairing as ended at once.

| For                                                                                                                                                                                                      | Against                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| While the socket is bound, the server counts that sender as having a guest. So the parked join stays parked, and another sender hosts beside it and pairs at once. No server, protocol or sender change. | One more socket for each delivered sender, for a short time. |

### D. As C, but the card also counts the pairing until then

The pairing keeps its place among the card's 4 until its sender has let go.

| For                                             | Against                                                                                                                                                                                                                                                                            |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A card never has more than 4 pairings' sockets. | With 4 paired, the card parks nothing in that window, so a fifth sender still waits. The pairing's view stays on "Receiving" after the submission arrived. The submission counts twice toward the link's 100, and its files count beside the pairing's reservation (0122 point 3). |
