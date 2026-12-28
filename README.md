# Fidant

Secure file transfer. Files are encrypted in the sender's browser, or in the CLI on the sender's computer when it sends the file itself, and no infrastructure (our servers, hosts, relays, email) can read file content, as long as fidant.se serves the published code (see `docs/how-fidant-works/what-fidant-doesnt-protect-against.md`, "The served code"), except through a peer-to-peer link that Fidant emails, which is off until verified transfers need it (`docs/decisions/0030-email-off-until-verified-transfers.md`), text that someone types by mistake after a Slack command, a link the sender's browser posts into a Slack conversation, which Slack keeps (see `docs/how-fidant-works/starting-from-slack.md`), and mail that someone sends to `limit@relay.fidant.se` (see `docs/decisions/0043-relay-share-per-address.md`). Verified transfers add BankID identity, a signed receipt, and a tamper-evident audit log.

fidant.se runs the app, and the CLI, `fidant`, sends too (`docs/features.md`). One link holds up to 10 items, files and secrets together. BankID, receipts and the audit log come later. How it works is in `docs/how-fidant-works.md`.

## Install the CLI

```sh
brew install fidant-labs/tap/fidant
```

On an Intel Mac this takes hours, because Homebrew first builds Node and the tools it needs from source.

## Run it locally

Prerequisites:

- Node 26. CI and the releases use the exact release in `.node-version`; any Node 26 works on your computer.
- pnpm, at the version pinned in `package.json` (`packageManager`).
- gitleaks (`brew install gitleaks`), only if you commit. The pre-commit hook fails without it.
- openssl, for the local certificate. macOS and Linux ship with it.

Start the server:

```sh
pnpm install
pnpm start
```

`pnpm start` builds the web client and serves it over HTTPS on port 8443 (set `PORT` to change it), on all network interfaces. The first start creates a self-signed certificate in `.certs/`. The addresses to open are printed on stderr.

Send a file or secret:

1. On the sending device, open the LAN address the server printed (like `https://192.168.1.20:8443`), not `localhost`. Links made on `localhost` won't work on other devices, and the page warns about it.
2. Accept the certificate warning. Do this once on each device.
3. Optionally type your name under "Your name", then add what to send: up to 10 items, files with "Add file" (or dropped on its box) and secrets with "Add secret", each in a box of its own. The name only travels inside the encrypted file description and, for a link Fidant emails (off by default), in the email too. The recipient sees it marked as not verified.
4. Add each recipient by name. Each one gets their own link. Names stay in the sender's browser, unless the sender types them after one of the Slack commands or puts them in a mail to `limit@relay.fidant.se`.
5. Copy each link and send it to that person yourself, for example in a chat.
6. The recipient opens the link, sees "You've been sent something" with the total size, and clicks Receive. A secret is shown on the page. For a single file, browsers with a save picker (desktop Chrome and Edge) ask where to save it, and others download it by themselves when the transfer is done, with a "Save file" button as a fallback. For several files, the same browsers ask for a folder, and others give each file a "Download" button.
7. The sender's card for that recipient changes to "Delivered straight to their device" when the recipient's checksum matches, or to "Delivered through <name>'s link" if our relay carried any of it, on an earlier try too, or the page can't tell.

Keep the sender's tab open until every recipient has what you sent. It goes directly from the sender's browser to each recipient's browser, so it is only available while that tab is open.

A link works once: after a confirmed delivery, opening it again shows "This link has already been used" while the sender's page still offers it. If the connection drops before delivery, the pages try to reconnect by themselves. If that fails, and not all of it had arrived, the recipient clicks "Try again", and the download continues where it stopped if it can, as long as both tabs stay open. If the recipient reloads or closes the page, the download starts from the beginning with the same link.

## Network tips

- With a local `pnpm start`, sender and recipients must be on the same network: it hands out no STUN or TURN servers unless `STUN_URLS` names STUN servers or `RELAYS_FILE` and `RELAY_MASTER_FILE` name a relay list and a master file (see "Server settings" below), so browsers connect only over local addresses.
- Email is off until verified transfers (`docs/decisions/0030-email-off-until-verified-transfers.md`). A local `pnpm start` sends no mail, so the send page offers no email field. To try emailed links, run `mailpit` in another terminal and start with `MAIL_ENABLED=1 MAIL_SMTP_URL=smtp://127.0.0.1:1025 MAIL_FROM="Fidant <noreply@example.se>" PUBLIC_ORIGIN=https://localhost:8443 pnpm start` (`PUBLIC_ORIGIN` is the address recipients open). Mailpit shows the mail at http://localhost:8025.
- The hosted site at https://fidant.se has a STUN and TURN relay, so browsers there can be on different networks.
- A phone hotspot is a reliable network for a demo.
- Guest Wi-Fi with client isolation does not work: devices on it can't reach each other.
- On macOS, a browser on another Mac needs Local Network access (System Settings → Privacy & Security → Local Network), or the page "can't be reached" even though `curl` works. Restart the browser after allowing it.

## What the server sees

- Random link IDs, and encrypted signaling messages it passes between browsers to set up the connection. It cannot read them, except for a link it emails (email is off) or one someone pastes after a Slack command, which it holds only while it answers Slack, so for any other link it cannot see or change the connection details (SDP, ICE candidates, DTLS fingerprints).
- The IP addresses of the browsers that connect to it, as any web server does.
- Each request Slack sends when someone runs one of our Slack commands, whole and in memory only while it is answered, with whatever was typed after the command. After Slack's signature check over the whole request, it reads only `command`, `response_url`, `channel_name`, `team_domain`, `user_id` and `ssl_check`, and logs nothing about it (see `docs/how-fidant-works/starting-from-slack.md`).

It never sees keys, file content, file names, sizes or types, with two exceptions. While email is on (it is off, see `docs/decisions/0030-email-off-until-verified-transfers.md`), it sees the key of a link it emails, and with that key it could get that link's file, name, size and type by putting itself between the browsers or opening the link itself, unless the sender compares the safety number with the recipient (see `docs/how-fidant-works/the-safety-number.md`). Second, it sees whatever someone types by mistake after one of our Slack commands (see `docs/how-fidant-works/starting-from-slack.md`). The three points below hold for everything else:

- Each link's secret is in the URL fragment (the part after `#`). Browsers don't send the fragment to the server.
- In a transfer, the file, its name, size and type travel only over the encrypted connection between the sender's browser or CLI and the recipient's browser or CLI. `fidant browser` first hands the file to the sender's own browser over 127.0.0.1.
- On that connection, file sizes are padded, so the network sees only a rounded size.

Server stdout is one JSON object per line, with allowlisted fields only: the event name, the first six characters of a link ID, a count of links, a message length in bytes, a reason or error code, the connection path (direct, stun, relay or failed), the port, and, for a relay's certificate key, the relay's ID, the key's SHA-256 and whether the server had kept that key earlier since it started. Messages for humans go to stderr.

## Known limits

- A link is a bearer token. Anyone who opens an unused link first gets what was sent, so a forwarded link can be taken by someone else.
- `pnpm e2e` runs in headless Chromium; Firefox and WebKit run nightly (`apps/e2e/README.md`). Results of manual runs in other browsers and on other devices are tracked in [docs/demo-results.md](docs/demo-results.md).
- Browsers without a save picker (Safari, Firefox) hold the whole received file in memory until it is saved, so very large files may fail there.
- One link holds at most 10 items, files and secrets together. To change what is sent, remove all recipients first, or, once a link has delivered, press "Send a new file or secret".

## Development

- `pnpm check`: lint, typecheck, unit tests and build. The pre-push hook runs it.
- `pnpm check:quick`: lint, typecheck and only the tests your changes can affect. Run it before each commit.
- `pnpm format`: fixes formatting and safe lint issues.
- `pnpm build`: builds the web client into `apps/web/dist`. It fails when the scripts named in the HTML of a page that `apps/web/lighthouserc.json` budgets come to more than its budget, with the response headers Lighthouse counts. The release build and `pnpm e2e`'s build skip the check, because they add bytes that the build Lighthouse measures doesn't have.
- `pnpm e2e`: builds the web client and runs the end-to-end tests in headless Chromium against the real server, with leak checks. Once per machine, install the browser with `pnpm --filter @fidant/e2e exec playwright install chromium`. `pnpm check` does not run it.

- `pnpm e2e:networks`: runs only `apps/e2e/tests/networks.spec.ts`, transfers between browsers in Docker networks behind simulated NAT routers. `--grep @recovery` runs only its recovery tests and `--grep-invert @recovery` the rest. See `apps/e2e/README.md`.
- `pnpm lighthouse`: builds the web client, starts the server on port 8444 and scores the public pages with Lighthouse (`apps/web/lighthouserc.json`), failing below each category's minimum or over a page's script budget. The local server sends no compression, so the budget counts scripts uncompressed and the timings are a worst case next to fidant.se's CDN, which sends brotli. `.github/workflows/lighthouse.yml` runs it every night and on a pull request that changes its inputs.
- `pnpm --filter @fidant/cli tarball`: bundles the CLI into `apps/cli/dist/fidant-<version>.tgz` with an `npm-shrinkwrap.json`. It installs with `npm ci --omit=dev --ignore-scripts` in the unpacked tarball, following that shrinkwrap; `npm install -g` ignores the shrinkwrap and isn't supported.

See [AGENTS.md](AGENTS.md) for the layout and conventions.

## Server settings

`pnpm start` serves on `PORT` (default 8443). The first start creates a self-signed certificate in `.certs/` (or in `CERT_DIR` if set); browsers show a warning once. It sends no mail unless `MAIL_ENABLED=1` and `MAIL_SMTP_URL`, `MAIL_FROM` and `PUBLIC_ORIGIN` are all set ("Network tips" shows how to try emailed links with Mailpit). It hands out no STUN or TURN servers unless `RELAYS_FILE` names a relay list in the format of `apps/server/relays.json` or `STUN_URLS` names `stun:` URLs, which it hands out with no credentials while the relay list is unset or empty. The server keeps the master its relay secrets come from in `RELAY_MASTER_FILE`, which it creates 0600 when missing. It has no default: the server refuses to start when `RELAYS_FILE` names a list and `RELAY_MASTER_FILE` is unset or empty. It answers Slack's commands at `/slack/command` only when `SLACK_SIGNING_SECRET_FILE` and `SLACK_TARGET_KEY_FILE` name a valid signing secret and target key and `PUBLIC_ORIGIN` is set, and finishes a Slack install at `/slack/oauth` only when `SLACK_CLIENT_SECRET_FILE` names a valid client secret and `PUBLIC_ORIGIN` is set. `RELAY_CHECK_MS` (how often the server checks the relays, every minute without it) and `SLACK_API_ORIGIN` (where Slack's Web API is, `https://slack.com` without it) are for tests only, and no deployment sets them. `pnpm e2e` sets the Slack secrets, the test target key, `PUBLIC_ORIGIN` and a stub of Slack's API for each run (`apps/e2e/src/stack/slack.ts`).
