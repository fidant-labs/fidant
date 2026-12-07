# 0110: One send page

- Status: Accepted
- Date: 2026-12-07
- Linear: FID-772

This record amends 0032 (`0032-slack-and-mattermost-commands.md`): read the points of it that "Replacements" below lists with those replacements, from FID-772's merge. It changes nothing in what counts as a leak (see point 8).

## Context

- The send page has two modes, File and Secret, chosen by a toggle and named in the address: `/send` or `/send/file` for a file, `/send/secret` for a secret, in Swedish `/sv/skicka`, `/sv/skicka/fil` and `/sv/skicka/hemlighet`. `/secret` and `/sv/hemlighet` redirect to the secret mode (`MOVED` in `apps/infra/edge/site.js`). `App.tsx` keeps one `SendPage` per mode, and each opens its own `/signal` connection when first shown.
- One send at a time: while one mode holds a send, both addresses and the header's Send lead to it and the toggle is off (`apps/web/src/lib/send-lock.ts`). Element IDs in secret mode carry a `secret-` prefix (`id()` in `SendPage.tsx`).
- A send carries one item. A file is a plain transfer, one META, CHUNKs, END, then RECEIPT, and the receive page streams it to disk through the save picker where the browser has one, else holds it in memory and warns above `BLOB_WARN_BYTES` (256 MB, `apps/web/src/lib/sink.ts`). A secret is a plain transfer of `secret.txt` of type `TEXT_TYPE`, at most `MAX_TEXT_BYTES` (32 KiB), sent only over a connection that carries it in one CHUNK (`textFitsOneChunk`), so its length doesn't show.
- 0109 added the bundle (`packages/transfer/src/bundle.ts`): one plain transfer whose bytes are a manifest and the items, read whole in memory and checked before RECEIPT. Only a request form of several fields uses it.
- Slack's commands answer with a link to `/send/secret` (`/fidant`, `/fidant-secret`) or `/send/file` (`/fidant-file`), with `#chat.<target>` in the fragment (0032, `apps/server/src/slack.ts`). The page reads the marker with `chatMarker` (`apps/web/src/lib/chat.ts`).
- `fidant browser` opens `HANDOFF_PAGE`, `/send/file`, or `HANDOFF_PAGE_SV`, `/sv/skicka/fil`, with `#local=<port>.<token>` (`packages/protocol/src/handoff.ts`). The server serves those two paths with headers that let the page reach 127.0.0.1 (`apps/server/src/server.ts`). Every released CLI, down to `MINIMUM_CLI` 0.8.0, opens them.
- A full load of `/send/secret` is an HTTP request to the CDN, so the CDN, and AWS, which also runs the load balancer, can tell that a visitor opened the secret mode (`docs/how-fidant-works.md`, "Modes").
- The user wants to send files and a secret together, from one page, and to have one way of sending.

## Options considered

### The page

| Option                                                  | For                                                                                   | Against                                                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Two pages, each taking more items of its kind           | The smallest change to the pages.                                                     | A file and a secret still can't go together. The toggle, the send lock and two signaling connections stay.             |
| One page with "Your name", then Add file and Add secret | One place to send anything. No toggle and no lock. One `SendPage` and one connection. | A larger change to `SendPage.tsx`, `App.tsx`, the header and every e2e spec that uses the toggle or the `secret-` IDs. |

### The routes

| Option                                 | For                                                                                                                    | Against                                                                                                      |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Keep `/send/file` and `/send/secret`   | Old links and bookmarks keep working.                                                                                  | Two addresses for one page, and the address still tells the CDN that a visitor came to share a secret.       |
| One `/send`, with a fragment for Slack | One address. The fragment never reaches the CDN or the server, so nobody on the way learns what the visitor will send. | Old links to `/send/secret` and `/secret` stop working. The handoff paths that released CLIs open must stay. |

### The wire

| Option                                              | For                                                                                                                                           | Against                                                                                                                                                                   |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A plain transfer for one item, a bundle for several | One item keeps today's code and its streaming to disk. No CLI change for one item.                                                            | Two shapes on the wire, and the receiver tells them apart, as a request form of one field does today (0109).                                                              |
| Every send a bundle                                 | One shape for every send. The receiver has one path and checks every offer against a manifest. No frame change: a bundle is a plain transfer. | The receiver must stream a bundle's items to disk, or a large file sent alone fills memory. Released CLIs send plain transfers, so the receiver accepts both for a while. |

### Receiving a large bundle

| Option                                   | For                                                                                                         | Against                                                                                                                                    |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| In memory, with the warning above 256 MB | 0109's code as it is.                                                                                       | A large file loses the streaming to disk it has today.                                                                                     |
| Stream the items to disk as they arrive  | No memory limit where the browser can save: one file through the save picker, several into a picked folder. | A streaming reader of the manifest and the items in the receive loop. Browsers without a folder picker still hold several items in memory. |

### The CLI

| Option                       | For                                                                       | Against                                                                              |
| ---------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| In the same pull request     | Parity at once.                                                           | A much larger pull request, with argument syntax for several items and a floor bump. |
| A follow-up, listed as a gap | The page ships first. Nothing on the wire changes, so released CLIs work. | `fidant send` sends one item until the follow-up lands.                              |

## Decision

One send page at `/send` (`/sv/skicka`) takes files and a secret. Every send becomes a bundle, and a link can carry several items. Three issues deliver it: FID-772 the page, its routes and the Slack links, with one item per send and no change on the wire; FID-773 bundle-only sends; FID-774 several items.

1. **The page.** `/send` (`/sv/skicka`) has no File/Secret toggle. At the top is "Your name", the sender's name that the `from` field holds today. Below it, side by side: Add file, a drop area with the file input over it, like today's drop box, and Add secret, a button that opens the secret box. `App.tsx` keeps one `SendPage`, which opens one `/signal` connection. The send lock and the `secret-` ID prefix go. Request answers (`/s/`, 0107, 0109) don't change.
2. **The routes.** `/send/secret`, `/sv/skicka/hemlighet`, `/secret` and `/sv/hemlighet` go, from the router, the prerendered pages and `PAGES` and `MOVED` in `apps/infra/edge/site.js`. `/send/file` and `/sv/skicka/fil` stay only because they are `HANDOFF_PAGE` and `HANDOFF_PAGE_SV`, which released CLIs' `fidant browser` opens. They render the same page, with the handed file, and the server keeps their headers. No link on the site points to them.
3. **Slack.** The commands link to `/send` with the item in the fragment, before today's marker, joined by `&`: `/send#secret&chat.<target>` for `/fidant` and `/fidant-secret`, `/send#file&chat.<target>` for `/fidant-file`. The page reads the part before `&` as the item and gives `#` and the part after it to `chatMarker` and `slackTarget` as today. `#secret` opens the page with the secret box shown and focused, `#file` ready for a file. The post's first line names what the sender sent, a file or a secret, not a mode. The fragment never reaches the CDN or the server. `connect-src https://hooks.slack.com` stays on the send page's addresses, now `/send`, `/sv/skicka` and the two handoff paths.
4. **FID-772: one item per send.** Picking a file while a secret is open, or adding a secret while a file is picked, replaces the other. A file still goes as a plain transfer that streams to disk, and a secret as `secret.txt` in one CHUNK. Nothing on the wire changes, so `FRAME_VERSION` and `MINIMUM_CLI` stay.
5. **FID-773: every send a bundle.** The page and the CLI send every transfer as a bundle (0109's format), one item included. The receiver reads the manifest as the bundle streams and writes each item to disk as it arrives: one file through the save picker, several into a picked folder where the browser has a folder picker (Chromium), and in memory with the warning above 256 MB elsewhere. It checks the bundle before RECEIPT, as 0109 point 4 does. A bundle that holds only a secret still goes in exactly one CHUNK, padded as a lone secret is today: its header and manifest fit in the room between `MAX_TEXT_BYTES` (32 KiB) and the longest secret's 30,000 bytes. The receiver keeps accepting a plain transfer of one item, from released CLIs, until `MINIMUM_CLI` passes every CLI that sends one. FID-773 bumps the CLI's version, raises `MINIMUM_CLI` as `cli-floor.ts` requires, and says when the plain path goes.
6. **FID-774: several items.** A send carries up to 10 items, at most one of them a secret, on one link. The receiver checks the bundle against its own manifest, as `readBundle` does: at most 10 items, at most one secret, and sizes that add up to the bundle exactly. It refuses a mismatch before RECEIPT. The CLI gets `fidant send <file>... [--secret]`.
7. **The CLI.** `fidant browser` keeps opening `HANDOFF_PAGE`, which now shows the one page. Until FID-773 and FID-774 land, `fidant send` sends one item, as the page does in FID-772, so no parity gap is needed now. Each of those issues lands the page and the CLI together, or adds its gap to `apps/cli/src/parity.ts`.
8. **The leak model.** No exception is added or widened. The fragment holds no key and stays in the browser. A bundle's manifest, which holds names, types and sizes, travels only inside its encrypted CHUNKs (0109 point 11).

### Replacements

| Record | Where it says                                                                                                        | Read                                                                                                                                                                 |
| ------ | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0032   | "The reply": the links `https://fidant.se/send/secret#chat.<target>` and `https://fidant.se/send/file#chat.<target>` | `https://fidant.se/send#secret&chat.<target>` and `https://fidant.se/send#file&chat.<target>`, and the link's text `https://fidant.se/send` (this record's point 3). |
| 0032   | "The page opened from a chat": `#chat` after `/send/secret` or `/send/file` marks a page opened from Slack           | `#chat` after `#file&` or `#secret&` on `/send` (`/sv/skicka`) marks it (this record's point 3).                                                                     |
| 0032   | "The post": the first line says "shared a secret" in secret mode and "shared a file" in file mode                    | It says what the sender sent (this record's point 3).                                                                                                                |

## Consequences

- One place to send a file or a secret, with one signaling connection. The toggle, the send lock and its rerouting go.
- The CDN can no longer tell a file send from a secret send by the address: every send page loads as `/send` or `/sv/skicka`, and the item is in the fragment. "Modes" in `docs/how-fidant-works.md` loses the paragraph about the secret address and about two sender connections from one address.
- Old links and bookmarks to `/send/secret` and `/secret` stop working. A Slack reply already posted with an old link works only while its target is valid, at most 30 minutes, and only until the release that removes the route.
- From FID-773, a large file sent alone streams to disk as today only where the receiver streams the bundle. The receive code holds two paths, bundle and plain, until the floor passes the CLIs that send plain transfers.
- From FID-774, a bundle with a secret and files shows its total size roughly, as any file does, so the secret's length is hidden less than a lone secret's, which still takes exactly one CHUNK. The number of items and their sizes stay inside the encrypted CHUNKs.
- Every pull request of the three updates `docs/how-fidant-works.md`, the `technical` and /how text and `docs/features.md` for what it changes.
