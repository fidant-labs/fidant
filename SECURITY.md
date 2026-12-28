# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub, not in a public issue:
[report a vulnerability](https://github.com/fidant-labs/fidant/security/advisories/new). We'll reply there.

Don't include real files, transfer links or personal data in a report.

## Supported versions

Only the current `main` branch gets security fixes. [fidant.se](https://fidant.se) runs the `production` branch, which `.github/workflows/promote.yml` moves forward to each merge on `main`, so a fix reaches the site within minutes of its merge.

## Scope

Fidant encrypts files in the sender's browser, or in the CLI on the sender's computer when it sends the file itself, and no infrastructure (our servers, relay, hosts or email) should be able to read file content, file names, file metadata or keys, except through a peer-to-peer link that Fidant emails, which is off until verified transfers need it (see `docs/how-fidant-works/emailed-links.md`), text that someone types by mistake after one of our Slack commands, which Slack sends to our signaling server, a link the sender's browser posts into the Slack conversation the command came from, which Slack keeps (see `docs/how-fidant-works/starting-from-slack.md`), and mail that someone sends to `limit@relay.fidant.se` or `privacy@fidant.se` (see `docs/decisions/0043-relay-share-per-address.md` and `docs/decisions/0238-mail-to-privacy-in-the-leak-model.md`). Anything that breaks that promise is in scope, for example:

- a key, file content, file name or file metadata reaching the server, the relay or a log
- text typed after one of our Slack commands reaching a log, a response or anywhere but the memory of the signaling server and its load balancer
- a post from the send page that goes anywhere but the command's `response_url` on `https://hooks.slack.com`, or carries anything but the recipient's link, its line and a line that mentions the sender
- a way to open a transfer without its link
- a changed or damaged file being saved by the recipient
- XSS, CSP or header weaknesses in the web client
- weaknesses in the signaling server or the AWS infrastructure in `apps/infra`

What counts as a leak is defined in [docs/decisions/0001-e2e-tests-and-leak-model.md](docs/decisions/0001-e2e-tests-and-leak-model.md).

These are known limits, not vulnerabilities (see the [security page](https://fidant.se/security)):

- anyone who has a transfer link can open the file
- the sender's name is not verified
- the two sides, each a browser or the CLI, see each other's IP addresses; our relay sees both, even when the file goes directly, and roughly the file size when it carries the file
- an already compromised computer can read the file before encryption or after decryption

Fidant has not been independently audited yet.
