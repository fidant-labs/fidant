# 0110: One send page

- Status: Proposed
- Date: 2026-12-07
- Linear: FID-772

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
