# Modes

Three independent choices set how a transfer runs. Every combination uses the same keys, frames and checks.

| Choice | Modes | Details |
| --- | --- | --- |
| What is sent | Up to 10 items on one link: files, picked on the send page (`/send`), one of them handed to it by the CLI on the same computer, or sent by the CLI itself, and shared secrets the sender types or pastes on the same page, or types, or pipes when there is one, into the CLI (`fidant send --secret`) | "The transfer", "Sharing a secret", "Handing a file from the CLI", "Sending from the CLI" |
| How the link reaches the recipient | The sender copies the link and passes it on over any channel they choose, and the secret never leaves the sender's browser or the CLI; or, while email is on, the sender gives an email address and our server emails the link and a one-time code; or, on a page opened from a Slack command, the sender's browser posts the link and its line, after a line that mentions the sender, into the conversation the command came from, through Slack and not our server; or the other way round: the recipient makes a request link on the Request a file page (`/request`) or with `fidant request`, which holds no secret, and gives it to the sender, whose public key the page or the CLI then gets in signaling | "The link", "Emailed links", "Starting from Slack", "Requesting a file" |
| The route the encrypted traffic takes | Direct over local addresses, direct through public addresses learned from STUN, or through our TURN relay, which is off unless the sender allows it, for the send or for one link when asked | "How the file travels", "Allowing the relay" |

Emailing a link is offered only when the server has a mail service and `MAIL_ENABLED=1` (see "The mail service"), and it is the one mode in which a link's secret reaches our server. A request link has no secret to reach it: each side derives the secret from its own private key and the other's public key (see "Requesting a file").
