# 0043: The command finds its signaling server, and sends the sender's name and the file type

- Status: Accepted
- Date: 2026-12-01
- Linear: FID-537

This record amends 0041 (`0041-send-from-the-command-line.md`). Read these parts of 0041 with the replacements under Decision below: where the page's signaling default lives (under Decision, the move to `packages/transfer`), the last sentence of "Where content and keys may appear" (what the server and relays see), and, under Consequences, its first bullet (what the server sees), the new traces on the sender's machine and the FID-537 entry in its list of gaps.

## Context

- Under 0041 the command opens its signaling socket at `wss://<origin's host>/signal`. The pages can name another server: a release build bakes the first entry of `apps/web/signals.json` (`sto.signal.fidant.se`) into the page, and the box's build bakes none (0023). After the cutover (FID-263) `https://fidant.se/signal` answers 404, so the command would stop working. Signaling state lives in one server, so the command must use the server the recipient's page uses.
- Under 0041 the command sends an empty sender's name and an empty file type in META. The page lets the sender type a name the recipient sees, and a browser's `File.type` gives the type from the extension.

## Options considered

- **Publish the pages' list at `/signals.json`, and let the command read it.** One more public file of public addresses, the same for every visitor, served where the pages are.
- **Read the address from the origin's CSP header.** No web change, but the CSP lists the addresses a page may use, not the one it uses, so it breaks once it allows two.
- **Only `--signaling`, with a default changed by hand at the cutover.** Old checkouts would break at the cutover.

## Decision

- A build made with `SIGNALS_FILE` also publishes the checked list at `/signals.json`. The check (`signalingUrlFrom`, with `isSignalingUrl`) moves to `packages/transfer/src/signaling-list.ts`; the page's default (`defaultSignalingUrl`) stays in `apps/web/src/lib/signaling-list.ts`. This replaces 0041's sentence on where the page's default stays.
- The command sends `GET /signals.json` to the origin, with no body, cookies or file data, following no redirect, for at most 10 s and 64 KiB (`apps/cli/src/signaling.ts`). A list that passes the check gives its first entry. A 404 means the pages connect to their own host, so it uses `wss://<origin's host>/signal`, as under 0041. Any other answer stops the command with a hint to name the server with `--signaling`.
- `--signaling wss://<host>/signal` skips the request and names any server, ours or anyone's. That server then sees what our server sees of a sending page, the sender's IP address and the link IDs included. Before the cutover, `sto.signal.fidant.se` (`FidantSignal`'s load balancer and log group) gets them only when named this way. A link connects only when the recipient's page uses the same server, and `--help` says so.
- `--from <name>` and the menu's From row give the sender's name, checked as the page checks it, and META carries it to every recipient, over the encrypted channel only. META carries a type the command guesses from the extension (`apps/cli/src/file-type.ts`), as a browser's `File.type` does. The command refuses, before any network request, a file name or a sender's name the page would refuse.
- This replaces 0041's "What the server and relays see is what they see from the page" and its first bullet under Consequences: the signaling server sees what it sees of a sending page, as 0041 says, but it is the one the command found or `--signaling` named, which need not be ours, and the origin also gets the command's `GET /signals.json` (and, as under 0041, its `HEAD` reach check), which no page makes, because a page has its address built in.
- This replaces 0041's new traces on the sender's machine: the command line in shell history and, while it runs, in the process list, which other users of the machine can read, holds the file's path, every `--to` name, the `--from` name and the `--signaling` server.
- This removes the FID-537 entry (the signaling address of the pages' list, the sender's name and the file type) from 0041's list of gaps.

## Consequences

- The origin sees one more request from the command, a `GET /signals.json` from the sender's IP address, as it sees any page load.
- A sender who names another server with `--signaling` hands it the traces our server would get. That is the sender's choice, like sending from a page someone else hosts; the file, its name and the keys still never reach it.
- An older checkout reads `/signals.json` with the strict check, so a later field in its entries stops older checkouts until they update.
- After the cutover a missing `/signals.json` on the CDN would also answer 404, and the command would go to `wss://fidant.se/signal`, which no longer answers. The 404 fallback goes, or becomes a stop, when the box stops serving pages (FID-263).
- Checks: `apps/e2e/tests/cli-send.spec.ts` covers only the 404 fallback, because the e2e stack builds without `SIGNALS_FILE`. The list branch, `--signaling` and `--from` are covered by unit tests (`apps/cli/src/signaling.test.ts`, `main.test.ts`, `menu-state.test.ts`, `sender.test.ts`). Like the command's socket under 0041, its `GET /signals.json` reaches no recorded observation point (FID-566).
- `docs/how-fidant-works.md` lists these traces under "Every path and its traces".
