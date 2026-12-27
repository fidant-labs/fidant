# 0184: Several transfers per tab, each with a way back

- Status: Proposed
- Date: 2026-12-26
- Linear: FID-950
- Features: send, request, pages

This record amends 0171 (`0171-clear-a-finished-transfer.md`): read the part that "Replacements" below lists with its replacement. Nothing changes in how a file is sent, in any message or log field, or in what counts as a leak.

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

| Option                                                   | For                                                             | Against                                                                                |
| -------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| A. A row for each, with the text and buttons of today    | No new text or control. Which one and its state are in each row | Two rows take 83 to 95 px on a wide screen and up to 187 px at 320 px wide, in Swedish |
| B. A count, "2 transfers in this tab", that opens a list | One row at any number                                           | One more press, a menu to build, and the states are hidden until it is pressed         |
| C. One short button for each, "Send" and "Request"       | One row on most screens                                         | New words for each kind and state, and no room for "Clear it"                          |

## Decision

1. **A tab holds several transfers,** one on each of the four pages (option 1). A second tab stays possible, and nothing in the app asks for one.
2. **The pill has a row for each transfer on a page that isn't shown** (option A), active or finished, with the text and buttons that 0171 gives it. With one transfer it looks as before.
3. **The rows keep one order:** send, receive, submit, request. A row that changes state stays where it is, so a press lands on the row it was meant for.
4. **A screen reader hears only the row that changed,** not the other rows again. Each row is a group named by its text, which tells the "Go back to it" links apart.
5. **The pill never fills the window.** The page keeps room for it under its footer, and it scrolls from 224 px or 45 % of the window's height, whichever is less, and a little sooner in a window 640 px wide or more. In a small window, as at 400 % zoom or on a phone with text at 200 %, it doesn't float: it ends the page, after the footer, so it covers nothing. That is up to 384 px high when also under 640 px wide, under 320 px high at any width, and under 288 px wide at any height; at a larger text size these lengths grow as much as the text. A phone on its side is wider and keeps it in view. The page's own bottom bar follows the same rule and comes after the pill (FID-1020).
6. **The question names its transfer.** When "Clear it" asks first, the row says "What you received is lost unless saved." or "What you requested is lost unless saved.", because another row may hold something too.
7. **No link in the pill shows a key.** Each shows its page's path alone, and only a press goes to the whole address, as before.
8. **A link that sends and asks for a reply** (option 3) waits until users ask for it.

### Replacements

| Record | Where it says                                                                   | Read                                                                                         |
| ------ | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 0171   | Point 1: "An active one keeps its own pill, without 'Clear it', and goes first" | Each transfer has a row in the one pill, in a fixed order; an active one's has no "Clear it" |
| 0171   | Point 2: the pill's text changes to "What you haven't saved will be lost."      | The row's text changes to the one in point 6 for its page                                    |

## Consequences

- Closing the tab still ends every transfer in it. The browser asks first while one is open.
- A finished transfer now shows, with "Clear it", also while another one is active. Before, it waited for the active one to end.
- At 320 px wide in Swedish, two rows take up to 187 px, and three scroll.
- In a small window nothing shows the pill or the page's own bottom bar until the page is scrolled to its end. The send and submit pages show the bar's text above their cards there too. A screen reader still hears a row that changes, and Tab reaches the rows after the footer.
- `request.spec.ts` checks two rows, the way back from each, that each asks and clears alone, and that no control focus reaches is covered on each side of the limits in point 5, with three rows too, and with text at 150 % and 200 %. Not tried with a screen reader.
