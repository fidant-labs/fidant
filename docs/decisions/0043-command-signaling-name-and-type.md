# 0043: The command finds its signaling server, and sends the sender's name and the file type

- Status: Accepted
- Date: 2026-12-01
- Linear: FID-537

This record amends 0041 (`0041-send-from-the-command-line.md`) and 0023 (`0023-hosting-off-the-box.md`). Read these parts with the replacements under Decision below:

- In 0041: where the page's signaling default lives (under Decision, the move to `packages/transfer`), the last sentence of "Where content and keys may appear" (what the server and relays see), and, under Consequences, its first bullet (what the server sees), the new traces on the sender's machine and the FID-537 entry in its list of gaps.
- In 0023: the sentence under "Changes to the app code" that names `apps/web/src/lib/signaling-list.ts` as the home of `signalingUrlFrom`, and its replacement for 0041's FID-537 gap entry, which names `signalingUrlFor` in `apps/cli/src/sender.ts`.

## Context

- Under 0041 the command opened its signaling socket at `wss://<origin's host>/signal`. The pages can name another server: a release build bakes the first entry of `apps/web/signals.json` (`sto.signal.fidant.se`) into the page. Since the cutover (FID-263) fidant.se's pages come from the CDN and signal at `sto.signal.fidant.se`, and `https://fidant.se/signal` answers 404. Signaling state lives in one server, so the command must use the server the recipient's page uses. The cutover's stopgap (0023) maps `https://fidant.se` to the committed list's first entry in the command, and any other origin to its own `/signal`, so the command follows the checkout it runs from, not the live site.
- Under 0041 the command sends an empty sender's name and an empty file type in META. The page lets the sender type a name the recipient sees, and a browser's `File.type` gives the type from the extension.

## Options considered

- **Publish the pages' list at `/signals.json`, and let the command read it.** One more public file of public addresses, the same for every visitor, served where the pages are.
- **Read the address from the origin's CSP header.** No web change, but the CSP lists the addresses a page may use, not the one it uses, so it breaks once it allows two.
- **Keep the stopgap and add only `--signaling`.** The command keeps following its checkout, so a change of fidant.se's server breaks every checkout until it is pulled.

## Decision

- A build made with `SIGNALS_FILE` also publishes the checked list at `/signals.json`. The check (`signalingUrlFrom`, with `isSignalingUrl`) moves to `packages/transfer/src/signaling-list.ts`; the page's default (`defaultSignalingUrl`) stays in `apps/web/src/lib/signaling-list.ts`. This replaces 0041's sentence on where the page's default stays and 0023's on where `signalingUrlFrom` lives.
- The command sends `GET /signals.json` to the origin, with no body, cookies or file data, following no redirect, for at most 10 s and 64 KiB (`apps/cli/src/signaling.ts`). A list that passes the check gives its first entry. A 404 means the origin publishes no list: the command then keeps the stopgap's mapping (`fallbackSignaling`), so fidant.se gets the committed list's first entry, which covers a release that hasn't uploaded `/signals.json` yet and the way back to the box (0023), and any other origin gets its own `/signal`, where pages built without a list connect. Any other answer stops the command with a hint to name the server with `--signaling`. This replaces 0023's replacement for 0041's FID-537 gap entry.
- `--signaling wss://<host>/signal` skips the request and names any server, ours or anyone's. That server then sees what our server sees of a sending page, the sender's IP address and the link IDs included. A link connects only when the recipient's page uses the same server, and `--help` says so.
- `--from <name>` and the menu's From row give the sender's name, checked as the page checks it, and META carries it to every recipient, over the encrypted channel only. META carries a type the command guesses from the extension (`apps/cli/src/file-type.ts`), as a browser's `File.type` does. The command refuses, before any network request, a file name or a sender's name the page would refuse.
- This replaces 0041's "What the server and relays see is what they see from the page" and its first bullet under Consequences: the signaling server sees what it sees of a sending page, as 0041 says, but it is the one the command found or `--signaling` named, which need not be ours, and the origin also gets the command's `GET /signals.json` (and, as under 0041, its `HEAD` reach check), which no page makes, because a page has its address built in.
- This replaces 0041's new traces on the sender's machine: the command line in shell history and, while it runs, in the process list, which other users of the machine can read, holds the file's path, every `--to` name, the `--from` name and the `--signaling` server.
- This removes the FID-537 entry (the signaling address of the pages' list, the sender's name and the file type) from 0041's list of gaps, and with it 0023's replacement for that entry.

## Consequences

- The origin sees one more request from the command, a `GET /signals.json` from the sender's IP address, as it sees any page load.
- A sender who names another server with `--signaling` hands it the traces our server would get. That is the sender's choice, like sending from a page someone else hosts; the file, its name and the keys still never reach it.
- An older checkout reads `/signals.json` with the strict check, so a later field in its entries stops older checkouts until they update.
- A 404 for fidant.se still falls back on the checkout's committed list, so until a release built with this change uploads `/signals.json`, and whenever the box serves the pages again, the command follows its checkout, as under the stopgap.
- Checks: `apps/e2e/tests/cli-send.spec.ts` covers only the 404 fallback for an origin other than fidant.se, because the e2e stack builds without `SIGNALS_FILE`. The list branch, the fidant.se fallback, `--signaling` and `--from` are covered by unit tests (`apps/cli/src/signaling.test.ts`, `main.test.ts`, `menu-state.test.ts`, `sender.test.ts`). Like the command's socket under 0041, its `GET /signals.json` reaches no recorded observation point (FID-566).
- `docs/how-fidant-works.md` lists these traces under "Every path and its traces".
