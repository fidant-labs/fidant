# 0171: Clear a finished transfer from any page

- Status: Accepted
- Date: 2026-12-23
- Linear: FID-425
- Features: send, request, pages

This record amends 0098 (`0098-keep-a-relay-grant-across-a-reload.md`), 0125 (`0125-group-pairing-time-limit.md`) and 0153 (`0153-web-client-router.md`): read the parts that "Replacements" below lists with those replacements. Nothing changes in how a file is sent, in any message or log field, or in what counts as a leak.

## Context

Moving to another page of the site never reloads the tab, so the send, receive, submit and request pages stay mounted with all they hold (0153). While a transfer is active, a pill at the bottom of the other pages says so. Once it was done, nothing did but the check in the tab's icon. Whoever used the tab next could press Back or Send and see the file's name, the secret, the received file or the links.

## Options considered

What happens to a finished transfer when its page is left:

| Option                                                                          | For                             | Against                                                 |
| ------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------- |
| A. Clear it by itself                                                           | Nothing to press                | The person may still need the received file or the link |
| B. The pill stays, says the transfer is finished and offers "Clear it" (chosen) | Nothing is lost without a press | It takes a press                                        |

How the page is cleared:

| Option                                                | For                                                                                  | Against                                                              |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| A. The send page's reset, "Send a new file or secret" | Exists                                                                               | Only on the send page. It keeps the sender's name and the trace log  |
| B. Reload the tab                                     | Clears everything                                                                    | Ends a transfer open on another page, and fails without a connection |
| C. Unmount the page (chosen)                          | One way for all four pages. State, trace log, connections and object URLs go with it | Preact keeps the first tree it drew, see point 3                     |

What "Clear it" does where something was received, which may exist nowhere else:

| Option                                              | For                              | Against                                                               |
| --------------------------------------------------- | -------------------------------- | --------------------------------------------------------------------- |
| A. Clear at the first press                         | One press                        | A slip loses the only copy, and the link is used up                   |
| B. Ask only when the page knows a file wasn't saved | No question after a save to disk | The page can't tell for a text, a group's files or a blocked download |
| C. Always ask first (chosen)                        | True in every case               | One more press after a save to disk                                   |

## Decision

1. **The pill.** A finished transfer on a page that isn't shown has a pill that names it, such as "What you sent is still in this tab.", with "Clear it" and "Go back to it". An active one keeps its own pill, without "Clear it", and goes first. The four pages work the same way.
2. **Where something was received,** the receive and request pages, the first press only changes the pill's text to "What you haven't saved will be lost." and the button to "Clear anyway", which clears. The buttons don't move when the text changes. A double click counts as one press, and so does a held key.
3. **Clearing unmounts the page** and drops the address the app kept for it. The page closes its connections and its signaling socket, so the server no longer knows the sender's links. On the send page the `#chat` marker, its Slack target and the count of its posts go too, because they name the channel. They sit in one object that "Clear it" empties: closures of the app's first renders stay reachable, and would keep the values themselves. A receive page drops its `grant:` and `token:` entries from session storage, and a request card its `grant:`, also on Remove. Then the app draws itself again from its root, because Preact keeps the first tree drawn there, and with it the cleared page's last state.
4. **What stays:** the browser's history, with a receive link's key, downloads, the clipboard, the favicon store, notifications, what the browser saves with its session and, until the tab reloads or closes, the browser's own performance record (`performance.getEntries()`): the address the tab was loaded at, fragment included, and, in Chromium, addresses the tab moved to and Slack's reply address for each post. The text promises none of these. In a tab opened at a receive or request link, the router also keeps the path, link ID included, without what follows `#`, until the tab reloads. The browser's compiled code can keep the ID of a link the send page made, without its key.
5. **What waits.** A page that received something keeps its connection, and with it what arrived, until the sender has the RECEIPT and closes its side, or for at most 5 s after the RECEIPT went out (`DELAYS.linger`). Before, the page always waited the 5 s. Closing sooner could lose the RECEIPT, and the sender would read a delivered file as failed.
6. **After clearing,** focus goes to the shown page's title, and a screen reader hears "Transfer cleared.", again for each one cleared.

### Replacements

| Record | Where it says                                                                                          | Read                                                                |
| ------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| 0098   | Decision: "It lives as long as the tab: closing the tab ends it"                                       | "Clear it" and, for a request link, removing its card end it too    |
| 0125   | Point 4: after DECLINE the page "keeps the connection up for 5 s (`LINGER_MS`)"                        | Until the sender closes it, for at most 5 s                         |
| 0153   | "Kept pages: the send, receive, submit and request pages stay mounted and `hidden` outside the router" | They do until "Clear it" unmounts a page whose transfer is finished |

## Consequences

- Back to a cleared receive link opens it again. The link was used, so its page says it isn't active or was already used.
- Checked by hand on 2026-12-23 in Chromium, with a Playwright script outside the end-to-end harness that took heap snapshots before "Clear it", right after it and a minute later, on each of the four pages, a group request and a send opened from Slack. The names, labels, the file's name, the secret, the link's key and the Slack channel, workspace and target were there before and gone after. No connection, received file or key object was left.
- To repeat it: finish a transfer with names made for the test, leave the page, clear it, and search a snapshot from DevTools' Memory panel, or CDP's `HeapProfiler.takeHeapSnapshot`, for each of them. `delivery.spec.ts` does so for the receive page and fails without the last step of point 3. It can't for the send page, because Playwright holds on to the file input it filled, and with it the page's state. No test covers the heap of the other two.
- `App.tsx` outlives every page, so what it keeps for one isn't cleared by the unmount, nor is a value in a module: a change that adds some clears it in `clearPage` too, and holds it in a ref or an object, as point 3 says of the Slack target.
