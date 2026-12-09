# 0106: Requesting a file with the CLI

- Status: Accepted
- Date: 2026-12-07
- Linear: FID-741
- Features: request, cli

From FID-741's merge this record amends:

- 0001 (`0001-e2e-tests-and-leak-model.md`): read its class M with the replacement under "Replacements" below.
- 0041 (`0041-send-from-the-command-line.md`): read its classes C and K under "Where content and keys may appear", as 0063 replaced them, with the replacements below.
- 0063 (`0063-send-from-ci.md`): read "The sender's machine" with the replacement below.
- 0019 (`0019-relay-only-as-fallback.md`): read "Direct routes first", as 0097 replaced it, with the replacement below.
- "Where keys live" in `docs/invariant-exceptions.md`, which now lists the memory of the CLI on the machine a requester runs `fidant request` on, and "File content, names, metadata and keys", which now lists the name and the sender's `from` on that machine's stdout and stderr (see "The requester's machine").

With 0001 and 0041 amended, it joins the records that "What counts as a leak" in `docs/invariant-exceptions.md` lists.

## Context

### What is there

- 0063 chose request links, 0071 put their values in the leak model, 0074 gave the server the held `join`, 0084 built the Request a file page and 0105 named the flow Request and Submit. The requester's page makes a link ID and an ECDH P-256 key pair, shows `https://fidant.se/s/<link ID>#<public key>` and waits. A sender submits a file or a shared secret to it from the request link's page, the send page or `fidant submit`.
- Only a page can request. An AI agent or a script that wants a file from a person has no browser, so it can't make a request link or receive the file (FID-746 is a demo of exactly that). FID-741 adds `fidant request`: the CLI makes the request link, waits, receives the file, checks it and saves it.
- The CLI has only ever sent. It hosts, offers and never joins (0041, 0063 "The command floor"). This is its first recipient role, so it needs its own record and a security review: where it saves, how it names the file, and what the recipient's page shows that the CLI must show too.
- The request page lets the requester set nothing. Its link is `/s/<link ID>#<public key>` and holds no secret (0071).

### The receiving code

- The page's receiving code is in `apps/web`, but most of it is browser-neutral: `apps/web/src/lib/receive-file.ts` (the file loop, `receiveFile`, which checks the SHA-256 and sends the receipt), `apps/web/src/lib/receive-guards.ts` (how the page answers `refused`, `host-gone`, a dropped socket and an old server, and `relayRoute`, which queues signals until the sender's key is in) and `apps/web/src/lib/request-pin.ts` (`pinDecision`). `receive-file.ts` imports only the `Sink` type from `apps/web/src/lib/sink.ts`. The attempt loop that ties them together is in `apps/web/src/receive/ReceivePage.tsx`.
- `packages/transfer` already holds the rest: `createRecipientPeer`, the inbox, the frames, the keys, `request.ts` (`createRequest`, `parseJobKey`, `deriveRequestSecret`, `keyFingerprint`) and the signaling client.

### What `node-datachannel` can't do

- **No certificate fingerprint before the offer.** The recipient's peer (`packages/transfer/src/peer.ts`) commits to the fingerprint of its DTLS certificate, in a sealed `commit` message, before the sender makes its offer. libdatachannel makes its own certificate, so the CLI's `generateCertificate` in `apps/cli/src/rtc.ts` returned a stand-in with no fingerprint, and a Node recipient couldn't commit. FID-741's first commit reads it from a probe: the connection opens a channel named `probe`, makes a local offer, reads its `a=fingerprint:sha-256` line, rolls the offer back and closes the channel. The probe's ICE agent and certificate are the ones the answer then uses, so its fingerprint is the one the answer carries (`apps/cli/src/rtc.test.ts`). The probe's early ICE candidates come from that same agent, with the same ufrag and password, so they duplicate the answer's.
- **No ICE restart.** libdatachannel can't `restartIce()` (0041, 0097, FID-718). A sender's page adds the relay by an ICE restart when nothing connects within 3 s (0019), and recovers a drop by one (0031); either way it sends the recipient a `restart-offer`. We tried one on a Node recipient with `node-datachannel` 0.33.6: `setRemoteDescription` of an ICE-restart offer from Chromium threw "libdatachannel error while adding remote description: Invalid ICE settings from remote SDP". So a CLI recipient can't take a `restart-offer`: it can't add the relay that way, and it can't recover a drop that way.

### Where the keys and the file are

- The key invariant in `AGENTS.md` allows keys in the URL fragment, in browser memory, or in the memory of the CLI on the sender's own machine. 0063 added a CI runner the sender runs the CLI on (`docs/invariant-exceptions.md`, "Where keys live"). `fidant request` holds the request's private key, its ECDH shared bits and the derived secret, with every key derived from it (0071's class K), in the memory of the CLI on the requester's machine, which is neither.
- 0001's class C allows the file's content only in the sender's and recipients' browsers, and 0041 and 0063 add the memory of the CLI on the machine the sender runs it on. `fidant request` holds the content in its memory and writes it to a file on the requester's machine.
- The page leaves saving to the browser, which puts a download in its own folder and picks a free name. The CLI has to pick the folder and the name itself. The name comes from META, which the sender writes, so it is untrusted: it can hold `../`, a name the shell reads (`.bashrc`), a Windows device name or escape codes for the terminal. `decodeMeta` already refuses an empty name, control characters, bidi controls and blank fillers.

### The wire

- No message or field is new. The held `join`, `refused` with `busy` and `starting`, `host-gone` and the sender's unsealed key in its first `relay` all exist (0074, 0084), and a released CLI never joins, so the floor (0055) doesn't move.

## Options considered

### Where the file goes

| Option                                    | For                                                                      | Against                                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| A folder as the one argument, default `.` | Reads like `cp`. An agent or a job already works in a folder of its own. | The working folder can be one that the shell or a tool reads files from.                                         |
| `--out <path>`, a file or a folder        | Lets a script pick the exact file name.                                  | The name is then the requester's, and the sender's name is lost; a path to an existing file invites overwriting. |
| The user's Downloads folder               | Where the page's file ends up.                                           | No such folder on a CI runner or in a sandbox; differs per system.                                               |

### How the file is written

| Option                                                                         | For                                                                                                | Against                                                                                                             |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Open the final name with `wx` (`O_CREAT \| O_EXCL`), on a clash `name (1).ext` | Never replaces a file and never follows a symlink, in one system call. A failure removes the file. | A reader of the folder can see the file grow before the checksum is known.                                          |
| Write `name.part`, then `link()` it to the final name on a checked END         | The final name appears only for a checked file.                                                    | Two names to clean up; `link()` fails on some file systems (FAT, some network mounts), so it needs a copy fallback. |

### Asking before saving

| Option                                        | For                                                                                    | Against                                                                                   |
| --------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Ask on a terminal, `-y` to skip               | Like the page's Download click; the requester sees the name and the fingerprint first. | An agent or a job has no terminal and would always pass `-y`; more to build and test now. |
| No prompt: running the command is the consent | Simple. The file is only saved, never opened or run.                                   | A stranger who holds the link gets a file written without a look.                         |

### A shared secret submitted to the request

| Option             | For                                                 | Against                                                            |
| ------------------ | --------------------------------------------------- | ------------------------------------------------------------------ |
| Decline it         | Nothing secret lands in a log or a file by mistake. | A sender of a secret gets nothing through.                         |
| Print it on stdout | What an agent wants.                                | stdout is often a log; needs its own rules, like 0061's for links. |
| Write it to a file | Out of the log.                                     | A secret on disk, and the file name is ours to make up.            |

### The relay

| Option                                              | For                                                                               | Against                                                                                                                                        |
| --------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| STUN first, the sender's page adds the relay (0019) | Same as page to page: a direct route when there is one.                           | Needs the recipient to take a `restart-offer`, which it can't (above).                                                                         |
| TURN from the start whenever `joined` says `turn`   | Works without a restart. The CLI sender does the same after a grant (0041, 0097). | Reserves a relay address on every pairing where the sender allows the relay, and the relay can carry the file where a direct route would work. |

### The certificate fingerprint

| Option                                               | For                                                               | Against                                                                                                          |
| ---------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| The probe (above)                                    | No file, no new dependency; tested in `apps/cli/src/rtc.test.ts`. | Leans on libdatachannel keeping one certificate and one ICE agent per connection, which an upgrade could change. |
| Make a certificate and hand libdatachannel PEM files | The CLI knows the certificate it uses.                            | A private key written to disk, and a way to make an X.509 certificate in Node with no dependency.                |
| Skip the commit on the CLI                           | Nothing to build.                                                 | `peer.ts` requires it, and the sender's side waits for it.                                                       |

### Sharing the receiving code

| Option                                                                                                                    | For                                            | Against                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Move `receive-file`, `receive-guards` and `request-pin` to `packages/transfer`; the CLI writes its own small attempt loop | Small move, no change to the page's behaviour. | Two attempt loops, the page's and the CLI's, which can drift.                            |
| A shared recipient controller, as `sender-controller.ts` is for senders                                                   | One attempt loop.                              | Rewrites the receive page's loop, with recovery and the relay ask the CLI can't use yet. |

## Decision

`fidant request [<folder>]` makes a request link, waits for one sender, receives one file, checks it and saves it in the folder under the sender's name made safe, never replacing a file. It doesn't ask before saving, declines a shared secret, starts with the relay whenever the sender allows it, and ends the run on a lost connection. The fingerprint comes from the probe. `receive-file`, `receive-guards` and `request-pin` move to `packages/transfer`, and the CLI has its own small attempt loop (`apps/cli/src/receiver.ts`).

### The command

- **Arguments.** At most one folder, `.` by default. The CLI resolves it with `realpath`, and stops with exit 2 before any request when it isn't a directory it can write to. It never makes a folder. Options: `--origin`, `--signaling`, `--wait <minutes>`, `-h`/`--help` and `-V`. `--to`, `--from`, `--secret`, `--relay`, `--check`, `--print-links`, `--no-open`, `-y` and a second argument stop it with exit 2: the request link names no one, the requester gives no name (a requester name belongs to FID-744 and FID-745), the sender decides the relay, the safety number is off for a request (0084), and nothing prompts. `fidant --help` lists `request [<folder>]`.
- **Start.** As `fidant send`: the floor check (0055), then the signaling server from `/signals.json` or `--signaling`.
- **stdout.** Two lines at most. Line 1 is the request link, `<origin>/s/<link ID>#<public key>`, as soon as `createRequest` has made it. It holds no secret (0071). Line 2, only after a checked file is saved, is the saved file's absolute path. Nothing else goes to stdout, so an agent or a script reads the link from the first line and the file from the second.
- **stderr.** Status lines, with every string that comes from the sender passed through `printable()`: "Waiting for a sender…"; the sender's key fingerprint, `Sender's key fingerprint: <22 characters>`, with a line asking the requester to compare it with the one `fidant submit` or the `/s/` page shows; the offer's name, its size and, when the sender gave one, `From <name> (not verified)`; progress every 10 %; "Checksum matched"; then `Saved <path>`.
- **Waiting.** It joins with `wait` and runs no connect timeout until `joined`, then the page's 30 s, as 0084 point 7 says for the page. `busy` joins again after 5 s, `starting` retries as the page does, a socket that drops while it waits and `host-gone` before the file starts arriving park it again on a new attempt, and an old server's `bad-message` ends the run with "The server can't hold requests yet" (0084 point 8). `--wait`, 10 minutes by default, times only the wait until a file starts arriving. It never cuts off a transfer under way.
- **The sender's key.** As the page (0084 points 3 to 5): the first `relay` of a new pairing is the sender's key, the CLI derives the secret and the signal key, pins the key and only then makes its peer, with `NodeRTC`. A bad key, or the CLI's own, ends the run with no peer and no ICE candidate: "The sender's key didn't work". Any other key after the pin ends it with "Another sender connected to this request; run fidant request again for a new link". There is no "Wait for a new sender": a new run is a new request.
- **After the file.** Once the run ends, saved or not, the CLI closes its socket and never joins again.
- **An offer with the safety number on** ends the run with exit 1: the request has no safety number (0084).

### The relay

- When `joined` says `turn`, the CLI builds its connection with every server of `joined`, TURN included, from the start (`relayFromStart`, 0097), on every attempt. It can't take the `restart-offer` that adds the relay page to page (Context), so it doesn't wait for one.
- When `joined` has no `turn` and the server sends `turn-up` during a stall, the CLI prints "Waiting for the sender to allow our relay". A `refused` with `turn` before the channel opens starts a new attempt with the relay from the start, and keeps the pin.
- A `restart-offer` that arrives anyway, from a sender's page that stalled for 3 s or recovers a drop, fails in libdatachannel and ends the run with exit 1, as a lost connection does.

### Saving

- **The name.** META's name is untrusted. `safeName` replaces `/`, `\`, NUL and `<>:"|?*` with `_`, turns a leading `.` into `_`, strips trailing dots and spaces, puts `_` before a Windows device name (`CON`, `NUL`, `COM1` and the rest), trims the name to 255 UTF-8 bytes keeping its extension, and falls back to `file`. Then it checks that the name is its own `basename` and that `join(folder, name)` is directly in the folder.
- **Never replacing a file.** The CLI opens `join(folder, name)` with `wx` (`O_CREAT | O_EXCL`) and mode `0600`, so it never replaces a file and never follows a symlink, a dangling one included. When the name is taken it tries `name (1).ext` up to `name (99).ext`, then ends the run with exit 1. The file is never executable, and the offer's MIME type is ignored.
- **No partial file.** The file is made when the offer arrives, before the CLI accepts it. A checksum that doesn't match, invalid frames, a lost connection, a write that fails, a decline or a signal closes it and removes it. A reader of the folder can see the file grow while it arrives; only line 2 on stdout and exit 0 say it is checked.
- **Accepted only when checked.** The file counts as received only on an END whose SHA-256 matches. `receiveFile` then sends the receipt, the CLI prints line 2 and exits 0.
- **No prompt.** Running the command is the consent. The file is only saved, never opened or run. Asking on a terminal, with `-y` to skip, is FID-754; until then `-y` is refused, so a script that passes it won't change meaning later.
- **A shared secret** is declined: the CLI sends DECLINE, prints a line saying it can't receive a secret yet, and exits 20. Receiving one is FID-755.

### Exit codes

The CLI's codes (0057), with these meanings for `fidant request`:

| Code          | When                                                                                                                                         |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 0             | The file arrived, its checksum matched, and it is saved.                                                                                     |
| 1             | An old CLI or server, an unreachable server, a bad or another sender's key, a lost connection, a failed write, or no free name after `(99)`. |
| 2             | A usage error, a folder that isn't a writable directory included.                                                                            |
| 20            | Declined: the sender offered a shared secret.                                                                                                |
| 21            | Failed: a checksum that doesn't match, invalid frames, or a version that is too old on either side.                                          |
| 124           | Nobody submitted a file within `--wait`.                                                                                                     |
| 129, 130, 143 | SIGHUP, SIGINT or SIGTERM. The CLI closes its socket with 1000 and removes a partial file.                                                   |

### Security review

1. **Odd names and path traversal.** `safeName` as above, with unit tests for `../../x`, `a/b`, `.bashrc`, `CON.txt`, a 300-byte name, `.`, `..`, a trailing dot and a name of only underscores.
2. **Replacing files and symlinks.** `wx` as above. Tests: an existing file and a symlink at the name are left as they were, and the file lands under `name (1).ext`.
3. **Filling the disk.** The size comes from META, which the sender writes, and the CLI takes what the page would. A write that fails ends the run and removes the file. A cap, `--max-size`, is FID-756.
4. **No quarantine mark on macOS.** A browser marks a download with `com.apple.quarantine`, so Gatekeeper checks it on first open. The CLI, like `curl`, doesn't. Accepted, and stated in the docs. Setting the mark is FID-756.
5. **Terminal escapes.** The name and `from` go through `printable()` before they reach stderr, on top of `decodeMeta`'s refusals.
6. **Keys.** The request's private key, the shared bits and the derived secret, with every key derived from it, stay in the CLI's memory (below).
7. **Who can push a file.** Whoever holds the request link can submit a file of their own (0063, "What a request link doesn't stop"). The key fingerprint is the only check of who sent it. On a CI runner or in an agent's sandbox, whoever operates the machine can read the CLI's memory and the saved file. An AI agent that reads the file sends its content to the agent's model provider: that is the agent's own act, which `docs/how-fidant-works.md` lists under "What Fidant doesn't protect against".
8. **Network addresses.** The first sender to host the link learns the requester's network addresses from its ICE candidates, as with the page (0084 point 2). With `fidant request` that is the address of the computer, runner or sandbox the CLI runs on. The probe's early candidates go only to the paired sender, sealed like the answer's.
9. **The leak model.** The requester's own stdout and stderr hold the request link, which holds no secret, the fingerprint, which is not secret (0071), and the file's name, its size and the sender's `from`, as the page shows them. The e2e spec watches the name and `from` as canaries in every place but the CLI's own output (`cliOutputCaptures`). Neither private key can be read by a test, so 0063's key-capture gap holds here too, and is accepted again: no e2e test watches the request's secret, shared bits or derived keys when the CLI requests.

### The requester's machine

The machine a requester runs `fidant request` on is an exception to the key invariant, listed in "Where keys live" in `docs/invariant-exceptions.md`: the requester's own computer, a CI runner they run the CLI on, a hosted runner that the CI provider operates included, or the sandbox an AI agent runs it in, which the agent's host operates. The request's keys and the file's content are in the memory of the `fidant` process there, and the saved file is in the chosen folder. Whoever operates that machine can read that memory and that file, as malware on the requester's own computer could; `docs/how-fidant-works.md` lists it under "What Fidant doesn't protect against".

The file's name, its size and the sender's `from` go to stderr, and the saved file's path to stdout, as the page shows them on screen. Those are the requester's own, like the screen of the recipient's browser. On a runner or in a sandbox they go where the requester sends them, the job's log or the agent's transcript included. That is listed under "File content, names, metadata and keys" in `docs/invariant-exceptions.md`. The keys and the content stay out of both.

### Replacements

0001, 0019, 0041 and 0063 are amended, not superseded, and stay Accepted. Read them with these replacements from FID-741's merge:

| Record | Where it says                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Read                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0001   | Class M: "Allowed nowhere, except the receipt exception for the file name."                                                                                                                                                                                                                                                                                                                                                                                                                                              | As 0043 reads it, and also except a file's name and exact size, and the sender's `from`, in a file that `fidant request` receives: in the memory of the `fidant` process on the machine the requester runs it on, on its stderr, on its stdout as part of the saved file's path, and as the saved file's name in the chosen folder (0106, "The requester's machine"). Nowhere else.                                                             |
| 0041   | **C, content**, as 0063 replaced it: "Also in the memory of the `fidant` process on the machine the sender runs it on, which reads the file from disk, including the native `node-datachannel` code that runs in it. That machine is the sender's own computer or a CI runner the sender runs the command on, a hosted runner that the CI provider operates included."                                                                                                                                                   | The same, and with `fidant request` also in the memory of the `fidant` process on the machine the requester runs it on, the native `node-datachannel` code included, and in the file it saves in the folder the requester chose. That machine is the requester's own computer, a CI runner they run the CLI on, a hosted runner that the CI provider operates included, or the sandbox an AI agent runs it in.                                  |
| 0041   | **K, keys**, as 0063 replaced it: "Every link's secret and every key derived from it, and with `--answer` the job's private key, its ECDH shared bits and the request's derived secret with every key derived from it (0071's class K), also in the memory of the `fidant` process on that machine. A link, its secret included, may also go to the sender's system clipboard, screen and stdout as 0041 says. `--answer` hands out no link: it prints only the key fingerprint, which is not secret (0071), on stderr." | The same, with `fidant submit` for `--answer` (0105), and with `fidant request` also the request's private key, its ECDH shared bits and the derived secret with every key derived from it (0071's class K), in the memory of the `fidant` process on the machine the requester runs it on. `fidant request` prints the request link, which holds no secret, on stdout and the sender's key fingerprint, which is not secret (0071), on stderr. |
| 0063   | The sender's machine: "A CI runner that the sender runs the command on is an exception to the key invariant, listed in "Where keys live" in `docs/invariant-exceptions.md`, and counts as "the sender's machine" in 0041's classes C and K"                                                                                                                                                                                                                                                                              | The same, and the machine a requester runs `fidant request` on, their own computer, a CI runner or an AI agent's sandbox, is another exception, which counts as "the machine the requester runs it on" in 0041's classes C and K as 0106 reads them (0106, "The requester's machine").                                                                                                                                                          |
| 0019   | Direct routes first, as 0097 replaced it: "The same, except on a recipient's attempt that follows a grant for its link (0036, 0097): the recipient's page starts that connection with every server of `joined`, TURN included, and reserves a relay address at once."                                                                                                                                                                                                                                                    | The same, and except a recipient that is the CLI (`fidant request`): it starts every connection with every server of `joined`, TURN included, whenever `joined` says `turn`, and reserves a relay address at once, since it can't take a `restart-offer` (0106).                                                                                                                                                                                |

0041's third bullet stands for `fidant request` too: the content and the keys may appear nowhere else, and on a runner or in a sandbox that includes the job's log and the agent's transcript.

## Consequences

- `docs/invariant-exceptions.md` lists the requester's machine under "Where keys live", its stdout and stderr under "File content, names, metadata and keys", and 0106 among the records under "What counts as a leak". Changing it needs a maintainer's approval.
- `packages/transfer` gains `receive-file.ts`, `receive-guards.ts` and `request-pin.ts`, moved from `apps/web/src/lib` with no change in behaviour. The `Sink` type moves into `receive-file.ts`.
- `apps/cli` gains `save-file.ts`, `receiver.ts` and `request-command.ts`, and goes to 0.7.0. No message, field or log line is new, and a released CLI never joins, so `MINIMUM_CLI` stays.
- The parity rule in `AGENTS.md` covers the two senders, and `fidant request` is a recipient. What the Request a file page does that `fidant request` doesn't yet goes in `OTHER_GAPS` in `apps/cli/src/parity.ts`, each with its issue: continuing a dropped transfer (FID-753), asking before saving (FID-754) and receiving a secret (FID-755).
- The same pull request updates `docs/how-fidant-works.md` ("Requesting a file", "Sending from the CLI", "Every path and its traces" for the requester's computer, runner or sandbox, and "What Fidant doesn't protect against" for their operators and the missing quarantine mark), the `/how/cli` text in `apps/web/src/i18n/cli-en.ts` and `cli-sv.ts`, and the `apps/cli` Layout entry in `AGENTS.md`. Today those say the CLI only sends, that it writes nothing to disk, and that the CLI runs on the sender's computer.
- `apps/e2e/tests/request.spec.ts` gains `fidant request` with the `/s/` page and with `fidant submit`, the shape of FID-746's demo.
- Known gaps, accepted for now:
  - A lost connection ends the run, and the file is removed. The sender's page would recover by an ICE restart, which the CLI can't take. A new run is a new request. FID-753 tracks continuing a dropped transfer, and FID-718 an ICE restart in the CLI.
  - When the sender allows the relay up front, the CLI reserves a relay address on every pairing, and the relay can carry the file where a direct route would have worked. The relay sees both addresses, sizes, times and ciphertext, as it does page to page once the relay is added.
  - A sender's page that stalls for 3 s with no TURN on the CLI's side sends a `restart-offer`, which ends the run. With the relay allowed, the CLI's own relay address usually connects first.
  - The probe rests on libdatachannel keeping one certificate and one ICE agent per connection. `apps/cli/src/rtc.test.ts` fails if an upgrade changes that.
  - No prompt, no size cap and no quarantine mark (FID-754, FID-756). Labelled fields and a requester name are FID-744 and FID-745.
