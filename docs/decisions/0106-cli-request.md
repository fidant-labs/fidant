# 0106: Requesting a file with the CLI

- Status: Proposed
- Date: 2026-12-07
- Linear: FID-741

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
