# 0071: Request links in the leak model

- Status: Accepted
- Date: 2026-12-03
- Linear: FID-643
- Features: request, cli, leaks

This record amends 0001 (`0001-e2e-tests-and-leak-model.md`): read its class K, the first bullet of its "Not secret" list, its "Derived-value rule" and its "Key capture" with the replacements under "Replacements to 0001" below, from FID-643's merge. Read 0001 with the records that amend it: 0002, 0003, 0004, 0012, 0027, 0030, 0032, 0037, 0040, 0041, 0042, 0043, 0049 and this one. It changes neither 0041 nor the key invariant in `AGENTS.md`; the command's pull request (FID-645) amends both, as 0063 (`0063-send-from-ci.md`) says.

## Context

- 0063 chose request links for a CI job that a person waits for. FID-643 adds their core, `packages/transfer/src/request.ts`. No page or command uses it yet: the request page is FID-644 and `fidant --answer` is FID-645.
- What the module does:
  - Each side makes an ECDH P-256 key pair whose private key can't be exported (`createRequestKeyPair`). The recipient's page also makes a link ID, and shows the request link `${origin}/a/<linkId>#<public key>` (`createRequest`).
  - A public key is the raw uncompressed point, 65 bytes, as 87 base64url characters. The request link's fragment holds only the page's public key. The job's public key is to reach the page unsealed, in signaling (0063).
  - Each side derives the link secret (`deriveRequestSecret`): 256 bits of ECDH shared bits, then HKDF-SHA256 with the link ID's bytes as salt and info `fidant/v1/request` followed by the recipient's public key and then the job's. The secret is 43 base64url characters, like a recipient link's, and `keys.ts`, the frames and `peer.ts` use it as they use a link's secret.
  - The key fingerprint (`keyFingerprint`) is the first 16 bytes of the SHA-256 of the job's public key, as 22 base64url characters. The job is to print it on stderr, and the recipient may compare it in the page (0063).
- 0001 has no place for these values. Its class K lists "the fragment secret, the full key, every derived key". A request's derived secret is in no fragment. Its private keys and their shared bits are none of the listed keys. Its "Derived-value rule" makes each public key, which is computed from a private key, a secret, and it names fingerprints among the values that count as secrets.
- 0001's "Key capture" has tests read each secret from the fragment of a link they hold, with "No test endpoint, no build flag, no debug global". A request link's fragment holds no secret, and neither private key can be exported.

## Options considered

### Where the new values go

| Option                                                        | For                                                                                                                                 | Against                                                                                                                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Leave 0001 as it stands                                       | No change.                                                                                                                          | The public keys, which must cross signaling and the request link, would count as K by the derived-value rule, and the fingerprint with them. |
| Private keys, shared bits and secret K; the rest not (chosen) | Matches what each value protects. A public key and its fingerprint can't open a file, and 0063 assumes a hostile server holds them. | One more exception to the derived-value rule.                                                                                                |

### Watching the derived secret when no test plays a side

| Option                                                        | For                                         | Against                                                                                                           |
| ------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A test-only init-script hook on `crypto.subtle`               | Sees the page's derivation without app code | 0001 rejects it: fragile, and it hooks the code under test. It doesn't reach the command, which is not a browser. |
| A build flag or option that makes the keys extractable        | Direct access to the keys                   | 0001 rules out test-only code paths in the app: a flag left on is itself a leak.                                  |
| State the gap here, and leave it to FID-645's record (chosen) | Nothing in the app changes now              | Until FID-645 settles it, a test where the page answers the command watches no request secret.                    |

## Decision

### Replacements to 0001

0001 is amended, not superseded, and stays Accepted. Read it with these replacements from FID-643's merge:

| Where 0001 says                                                                                                                                              | Read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Class K: "the fragment secret, the full key, every derived key (signaling key, file and chunk keys), and the receipt salt. Allowed nowhere."                 | As 0043 reads it, and also a request's two private keys (the recipient page's and the job's), their ECDH shared bits, and the link secret derived from them, with every key derived from that secret. Allowed nowhere, as 0001 says of K: not in the request link, signaling, the server, a relay, a log or any other infrastructure. The derived secret is no link's fragment secret, so none of the exceptions for a fragment secret (an emailed link, text typed after a Slack command, a link posted into a chat, a mail to `limit@relay.fidant.se`) applies to it.                            |
| Not secret: "link IDs and their 6-character prefixes; transfer IDs; IVs and nonces; ciphertext; `paddedLength`; timestamps; identity data in verified mode;" | The same, and also a request's two public keys (the page's in the request link's fragment, the job's in signaling), in their raw and base64url forms, and the job's key fingerprint.                                                                                                                                                                                                                                                                                                                                                                                                               |
| Derived-value rule: "There are five exceptions:"                                                                                                             | There are six exceptions: (a) to (e) as 0001 lists them, and (f) a request's public keys, each computed from its private key, and the key fingerprint, computed from the job's public key.                                                                                                                                                                                                                                                                                                                                                                                                         |
| Derived-value rule: "Everything else counts as a secret: plain hashes, fingerprints, key IDs, checksums, truncations."                                       | The same, except what (f) covers. A request's key fingerprint is a hash of a public key, not of a secret.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Key capture: "Tests read the fragment secret from the link URLs they hold."                                                                                  | The same for links that hold a secret. A request link's fragment holds none. A test that plays one side of a request through `packages/transfer/src/request.ts` holds that side's key pair, and reads the other side's public key from the request link or from the recorded signaling. It derives the link secret with `deriveRequestSecret` and watches it as K with `watchKey`, as it watches a link's 43-character secret, and also watches the shared bits, which it computes with `deriveBits` from the private key it holds. The private keys can't be exported, so they are never needles. |

### The gap when nobody's keys are in a test

- When the recipient's page answers the `fidant` command, the page and the command each make their own key pair, and no test holds either private key. Then no test can derive the request's secret or its shared bits, so the leak checks don't watch them, or the keys derived from the secret.
- The file the test sends is still watched as usual. A leaked request secret, or a key derived from it, goes unseen there.
- FID-645's record settles this gap: it closes it in a way 0001's "Key capture" allows, or accepts it and says so. Nothing on `main` uses `request.ts` outside its unit tests, so no e2e test runs a request yet.

### The detector

This record changes no detector code in `apps/e2e/src/leaks/`. The detector checks values that a test registers. No test registers a request's values yet. When one does, the derived secret is a 43-character base64url string, which `watchKey` takes as it takes a link's secret, and the shared bits are 32 bytes, which it takes as bytes. The public keys and the fingerprint are never registered, so nothing flags them. The fingerprint is a SHA-256 of a public key, so it shares no window with the SHA-256 needles that `keySecrets` builds for each K value. 0001's check that a link ID shares no 16-byte window with any K value covers a request's link ID once its secret is watched. `createLinkId` in `packages/transfer/src/link.ts` makes the link ID from its own random bytes, apart from the keys.

## Consequences

- `AGENTS.md`'s "What counts as a leak" bullet lists 0071 among the records that amend 0001. 0063 is not listed: it is Proposed and amends nothing yet.
- No exception is added to the invariants in `AGENTS.md`: the public keys and the fingerprint are not keys, and the private keys and the derived secret are allowed nowhere. The job's private key and secret will sit in the memory of the `fidant` process, often on a CI runner. 0063 says FID-645 amends 0041's reading of class K and the key invariant for that. This record doesn't.
- The request page (FID-644) and the command (FID-645) build on these classes. Each adds its e2e spec, and the first test that plays a side of a request watches its secret and shared bits as above.
