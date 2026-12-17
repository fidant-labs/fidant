# 0156: The CLI makes its own connection certificate

- Status: Accepted
- Date: 2026-12-17
- Linear: FID-882
- Features: send, request, cli

This record amends 0106 (`0106-cli-request.md`), 0107 (`0107-request-forms.md`) and 0147 (`0147-shared-receiver.md`): read the parts that "Replacements" below lists with those replacements, from FID-882's merge. It changes no invariant and nothing in what counts as a leak.

## Context

The recipient of a transfer commits to the fingerprint of its DTLS certificate before the sender makes its offer. The CLI's library, `node-datachannel` on libdatachannel, makes a certificate of its own and shows its fingerprint only in an SDP. So 0106 had `fidant request`, and later `fidant receive`, make a probe offer on the connection, read the fingerprint and roll the offer back.

The rollback doesn't undo everything. Making an offer sets libdatachannel's ICE agent to the controlling role, and the agent keeps that role. The sender, who makes the real offer, is controlling too, so every connection to a CLI recipient started with an ICE role conflict. RFC 8445 says how two agents settle one. With Firefox that took about 1 s in a script that only connects, and often more than 3 s in the end-to-end tests. The sender's page gives a direct connection 3 s before it sends a `restart-offer` (0019), which a CLI recipient can't take, so the run then failed. That is why the Firefox nightly was red: on 2026-12-17, 8 of its 15 `fidant request` tests failed on `main`.

0106 looked at a certificate made by the CLI and turned it down for two reasons: a private key written to disk, and the work of making an X.509 certificate in Node with no dependency. The first doesn't hold. libdatachannel's options `certificatePemFile` and `keyPemFile` also take the PEM text itself (`src/impl/peerconnection.cpp` in v0.24.6).

## Options considered

| Option                                               | For                                                                   | Against                                                                                         |
| ---------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Make the certificate in the CLI, hand it over as PEM | No probe and no role conflict. The fingerprint is known at the start. | About 45 lines that write an X.509 certificate by hand. The key is also in Node's memory.       |
| Keep the probe, give Firefox longer than 3 s         | A small change.                                                       | Every pairing stays slow, the relay comes later for everyone, and a loaded machine still fails. |
| Keep the probe, fix the role in libdatachannel       | The fix is where the fault is.                                        | Waits for two upstream releases, and an offer really does mean controlling.                     |
| Add a certificate library                            | Less code of ours.                                                    | A new dependency in the CLI for one fixed certificate.                                          |

## Decision

1. `generateCertificate` in `apps/cli/src/rtc.ts` makes a self-signed P-256 certificate with Node's crypto, a fresh one for every connection, as browsers do. Node parses the result and gives its fingerprint.
2. The certificate and its key go to libdatachannel as PEM text. Neither is written to disk.
3. The certificate has the form of the ones the library makes itself (`node-datachannel` 0.33.7, built with OpenSSL): X.509 v1, the common name `libdatachannel`, a random 16-bit serial number, and valid for a year from an hour ago. DTLS 1.2 shows the certificate to the network, so in another form it would tell an observer that the app is the CLI.
4. The CLI's senders use the same certificate code. A sender makes the offer, so its role was right already.

### Replacements

- 0106, "What `node-datachannel` can't do", the first bullet from "FID-741's first commit", "The certificate fingerprint", "The fingerprint comes from the probe" in the Decision, and the known gap about the probe: the CLI makes the certificate, as above. There is no probe and there are no early candidates.
- 0106, "Security review", point 8, and 0107's replacement of that point: the sentence about the probe's early candidates falls away. The rest of the point stands.
- 0147, "The certificate": the CLI's fingerprint comes from the certificate it made, not from its connection.

## Consequences

- In the same script Firefox connects to a CLI recipient in about 60 ms where it took 1 s, and all 15 of those tests pass.
- The certificate's key is in Node's memory, next to the file keys that are already there, and goes when the process ends. Content stays encrypted apart from DTLS.
- `apps/cli/src/rtc.test.ts` fails if two CLI peers start with a role conflict, and if the answer carries another fingerprint than the one committed to.
- An installed CLI keeps the probe until it is upgraded, so the fix reaches people with the next CLI release. No signaling message, link or frame format changes, so `MINIMUM_CLI` stays. On the network, a CLI recipient's STUN checks now say from the start that it is the controlled side.
