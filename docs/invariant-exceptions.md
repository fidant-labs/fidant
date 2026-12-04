# Exceptions to the invariants

The first two invariants in the root `AGENTS.md` hold except in these places, and only these. A pull request that adds an exception or widens one updates this list and adds a record that amends `docs/decisions/0001-e2e-tests-and-leak-model.md`. A pull request that changes this file needs an approval from the `maintainers` team (Merging in `AGENTS.md`).

## File content, names, metadata and keys

Never sent to the server or any other infrastructure, and never logged, except:

- The BankID receipt text names the file.
- While email is on (it is off, see `docs/decisions/0030-email-off-until-verified-transfers.md`), when Fidant emails a peer-to-peer link, the link's key and the name the sender typed for themselves pass through AWS's load balancer in front of our server, our server and our mail service (see `docs/decisions/0012-email-recipients.md` and `docs/decisions/0023-hosting-off-the-box.md`).
- Slack sends whatever a person types after one of the Slack app's commands, which by mistake can be a secret, a file name or a link with its key, to the signaling container's load balancer and the container (`apps/server` on the local stack), where no code uses it, logs it or answers with it (see `docs/decisions/0032-slack-and-mattermost-commands.md`, "Text typed after a command").
- "Post in #channel", on a page opened from one of those commands, sends a recipient's link, key included, after a fixed line and, with a version 2 target, a line that mentions the sender's Slack user ID, from the sender's browser to the command's `response_url` on `https://hooks.slack.com`, never through our servers, and Slack keeps it in the conversation (see `docs/decisions/0032-slack-and-mattermost-commands.md`, "A link posted into a chat").
- Mail a person sends to `limit@relay.fidant.se` holds whatever they write or attach, which by mistake can be the file, a secret, a file name or a link with its key, and Amazon SES scans it and stores it in our request bucket, where AWS, a maintainer and any deploy job in `fidant-poc`, through what it deploys (`docs/decisions/0060-deploy-boundary-and-ci-qualifier.md`), can read it (a deploy job's read still counts as a leak) until a lifecycle rule deletes it 30 days after it was written and S3 removes it after that, and no code logs it (see `docs/decisions/0043-relay-share-per-address.md`, "Text written in a request mail").

## Where keys live

Keys live only in the URL fragment, in browser memory, or in the memory of the `fidant` command on the sender's own machine, except:

- The server-held half of a verified transfer's split key, which the server stores and releases only after the receipt is signed (see `docs/decisions/0001-e2e-tests-and-leak-model.md`).
- While email is on (it is off, see `docs/decisions/0030-email-off-until-verified-transfers.md`), the key in a peer-to-peer link that Fidant emails, which our server holds in memory only until it refuses the registering message, its one send attempt ends, or the sender's socket closes before the attempt starts, and which passes through AWS's load balancer on its way to our server and through our mail service (see `docs/decisions/0012-email-recipients.md` and `docs/decisions/0023-hosting-off-the-box.md`).
- The key of a link a person pastes after one of the Slack app's commands, which reaches the signaling container's load balancer and the container inside Slack's request, and stays in their memory only while the request is answered (see `docs/decisions/0032-slack-and-mattermost-commands.md`).
- The key in a link the sender posts with "Post in #channel", which the sender's browser sends to Slack and Slack keeps in the conversation (see `docs/decisions/0032-slack-and-mattermost-commands.md`, "A link posted into a chat").
- The key of a link a person writes in a mail to `limit@relay.fidant.se`, which Amazon SES stores in our request bucket, where AWS, a maintainer and any deploy job in `fidant-poc`, through what it deploys (`docs/decisions/0060-deploy-boundary-and-ci-qualifier.md`), can read it (a deploy job's read still counts as a leak) until a lifecycle rule deletes it 30 days after it was written and S3 removes it after that (see `docs/decisions/0043-relay-share-per-address.md`).

## What counts as a leak

What counts as a leak is defined in `docs/decisions/0001-e2e-tests-and-leak-model.md`, read with exactly these records that amend it: `docs/decisions/0002-evidence-model.md`, `docs/decisions/0003-audit-log.md`, `docs/decisions/0004-one-store-dynamodb.md`, `docs/decisions/0012-email-recipients.md`, `docs/decisions/0027-nightly-large-files-and-egress-block.md`, `docs/decisions/0030-email-off-until-verified-transfers.md`, `docs/decisions/0032-slack-and-mattermost-commands.md`, `docs/decisions/0037-leak-detector-accepted-gaps.md`, `docs/decisions/0040-hand-a-file-from-the-command-to-the-send-page.md`, `docs/decisions/0041-send-from-the-command-line.md`, `docs/decisions/0042-single-use-handoff-token.md`, `docs/decisions/0043-relay-share-per-address.md`, `docs/decisions/0049-record-the-commands-signaling.md`, `docs/decisions/0071-request-links-in-the-leak-model.md` and `docs/decisions/0081-share-a-link-from-the-command-on-macos.md`. A record that amends what counts as a leak adds itself to this list in the same pull request.
