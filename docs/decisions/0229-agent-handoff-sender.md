# 0229: How a receiving agent knows who sent the file

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-837
- Features: request, cli

## Context

- 0135 point 8 allows one kind of transfer between two AI agents: a one-time handoff while both run. The receiver runs `fidant request`, the sender `fidant submit`. It left to FID-837 to document this and to decide how the receiver knows who sent the file.
- Anyone with the request link can submit, and the first one is served (0063). `--from` isn't checked. `fidant request --check` needs a person at a terminal, and stops with exit 2 without one (0126). 0127's `fidant submit --check` will need one too.
- An agent runs `fidant request` with no terminal. It then saves the first file without asking (0132).
- What both sides print today, on stderr, with no terminal:
  - `fidant submit` prints `Key fingerprint: <22 characters>` before it connects. The key pair is made for that run only (0063).
  - `fidant request` prints `Sender's key fingerprint: <22 characters>` when it accepts the file, before it saves it. The file is encrypted with keys that come from that sender's key, and after the accept no other key is served.
- The fingerprint is 128 bits of a SHA-256, so nobody can make a second key with the same one (0063). It isn't secret (0071).
- The sender's key exists only once `fidant submit` runs, and that needs the request link. So nobody knows the fingerprint when `fidant request` starts.
- The two agents already have a channel, because the request link has to get from one to the other: a shared chat, a parent agent or their users. We don't know who else can read it or write in it.

Tried on 2026-12-28 against a local server, once with the CLI at the commit of 0.28.0 and once with `main`, with no terminal on either side:

| Run                                                                                                    | `fidant submit` | `fidant request` | The two fingerprints |
| ------------------------------------------------------------------------------------------------------ | --------------- | ---------------- | -------------------- |
| One agent requests, the other submits                                                                  | 0               | 0                | the same             |
| A stranger with the link submits first, with `--from Anna`                                             | 124             | 0                | differ               |
| The link is swapped on its way to the sender, and the stranger passes the same file on to the real one | 0               | 0                | differ               |
| A file name and a `--from` that both imitate the fingerprint line                                      | 0               | 0                | the same             |

In the second and third run the receiver has a file that came from the stranger, and exit 0. Only the fingerprint shows it. In the last run the imitations are in the log, but not as a whole line, so a search for the whole line doesn't find them.

## Options considered

"Someone else with the link" can read the channel but not write in it. "A swapped link" is someone who changes the link on its way to the sender, but not the message with the fingerprint. "A hostile server" is our signaling server or a relay. None of the options stops a hostile sender, one who is who the receiver expects and sends a harmful file, or someone who can change every message between the two agents.

| Option                                                                                       | Someone else with the link                                     | A swapped link                                                                              | A hostile server                       | Cost                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Compare the two fingerprints afterwards, before the file is used                          | Found.                                                         | Found, after the stranger has the file.                                                     | A swapped sender's key is found.       | No code. One message from the sender. The file is in the folder by then, and the agent has to do the check.                                                                               |
| B. `fidant request` takes the expected fingerprint as an option at its start                 | Turned away.                                                   | As A, and nothing is saved.                                                                 | As A, and nothing is saved.            | The sender must have its key before the request exists, so keep it on disk between two commands. That needs an exception to the key invariant, and a key used again is a lasting pairing. |
| C. `fidant request` holds the offer until it is given the expected fingerprint while it runs | Turned away. The CLI could go on waiting for the right sender. | As A, and nothing is saved.                                                                 | As A, and nothing is saved.            | A new option, a way to give a running command a line, and rules for `--wait` and for other senders. The proof is the same as A's.                                                         |
| D. Both print the safety number (0120) with no terminal, and the agents compare it           | Found.                                                         | Found, but for one guess in a million, after the stranger has the file.                     | Found, but for one guess in a million. | New output, and six digits where A has 128 bits. It is short for people to read aloud, which agents don't need.                                                                           |
| E. The sender gives the file's own SHA-256, and the receiver compares it                     | A different file is found.                                     | Not found when the stranger passes the same file on. The receiver still has the right file. | A different file is found.             | No code. The hash is in both transcripts, and whoever has the same file can recognize it. The hash of a short secret can be guessed back to the secret.                                   |
| F. A one-time code in `--from`                                                               | Found, if the code went by a channel they can't read.          | Not found: the stranger gets the code with the file and passes it on.                       | Found.                                 | No code. A secret in both transcripts.                                                                                                                                                    |
| G. A lasting identity for each agent, such as a signing key                                  | Found.                                                         | Found before the file goes, if the receiver has one too.                                    | Found.                                 | Keys to store, hand out and take back. FID-837 and 0135 point 8 rule out lasting pairings.                                                                                                |
