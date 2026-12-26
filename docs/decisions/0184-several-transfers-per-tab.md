# 0184: Several transfers per tab, each with a way back

- Status: Proposed
- Date: 2026-12-26
- Linear: FID-950
- Features: send, request, pages

## Context

- Someone may want to send a file and ask for one back at the same time, for example a contract to be returned signed.
- One tab already holds several transfers. The send, receive, request and submit pages stay mounted, hidden while another page shows (0153), and a move to another page never reloads the tab. So a tab can hold up to four: a send, a request, what a link sent it and what it submits to one.
- The menu shows a live dot at Send and at Request, the tab's icon sums up all transfers, and the browser asks before a tab with an open transfer closes.
- Several tabs work too. Each has its own signaling socket, keys and connections, and shares nothing with the others.
- The pill at the bottom of the page names one hidden transfer: the first active one, else the first finished one (0171). With a send and a request both running, a third page such as `/how` has a way back only to the send. What was received has no dot in the menu either, so behind another transfer nothing on the page shows it.

## Options considered

How many transfers a tab holds:

| Option                                              | For                                                    | Against                                                                                              |
| --------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| 1. Several per tab, as now, and a way back to each  | One place to watch. Works by pressing Send in the menu | Closing the tab ends all of them. The pill has to show each one                                      |
| 2. One per tab                                      | A simpler model                                        | The app has to stop or warn at a second transfer and send people to a new tab, and undoes what works |
| 3. One link that sends a file and asks for one back | One link for the contract                              | A new kind of link, in the CLI too (feature parity in `AGENTS.md`). Nobody has asked for it          |

How the pill shows several:

| Option                                                   | For                                                             | Against                                                                          |
| -------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| A. A row for each, with the text and buttons of today    | No new text or control. Which one and its state are in each row | Two rows take 83 px on a wide screen and up to 187 px at 320 px wide, in Swedish |
| B. A count, "2 transfers in this tab", that opens a list | One row at any number                                           | One more press, a menu to build, and the states are hidden until it is pressed   |
| C. One short button for each, "Send" and "Request"       | One row on most screens                                         | New words for each kind and state, and no room for "Clear it"                    |
