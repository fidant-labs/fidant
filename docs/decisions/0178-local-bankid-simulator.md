# 0178: Write our own local BankID simulator

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-34
- Features: verified

This record amends 0002 (`0002-evidence-model.md`), which stays Accepted: read the rows of its table "The BankID sign API" marked Unverified with what Context below says of them. A later version of simple markdown stays unverified.

## Context

- Verified transfers log people in and take their signatures with BankID (0002). Tests and demos run with no internet, so they need a stand-in that answers as BankID's Relying Party API v6.0 does.
- What 0002 stores as evidence is the `signature` and `ocspResponse` of a completed order. The code that will check them is worth testing only against a signature and a response that verify, and against ones that don't.
- BankID publishes how to check them, in seven steps ("Verifying signatures" on developers.bankid.com), what the signature holds (`signature-profile.pdf` there) and the API as OpenAPI (`openapi-auth-sign-6.1.11.yaml`). All were read on 2026-12-26.
- These settle the other rows that 0002's table marks Unverified: visible text is at most 40,000 and hidden data at most 200,000 base64 characters; `risk` is returned only when asked for; the signature holds the client's version, device type, device information and a hardware id; and the profile names no element for the user's IP address.
- Two signatures from BankID's test environment, published in other projects' test data, settle what the profile leaves open: the order of the elements, `visible="wysiwys"`, the namespaces, two certificates between the user's and the root, and the personal number in the certificate's `serialNumber`. Each element's bytes there are already its canonical form.

## Options considered

| Option                                                                                                                                                            | For                                                                                                | Against                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. `bankid/testing` of the npm package `bankid` (`anyfin/bankid`)                                                                                                 | Maintained, follows the same OpenAPI file                                                          | "The fake signs nothing": its signature and OCSP response are placeholders. It runs inside the server's process, so switching to BankID is a code change                                                   |
| B. Another simulator: `AyoyAB/bankid-service-fake`, `lucasros98/bankid-mock`, `swedish-council-for-higher-education/sim-bankid` or ActiveLogin's simulated client | Exists                                                                                             | None makes a signature to check: the first fills it with random bytes (and was last changed in 2023), the second returns fixed words, the third leaves both fields out and ActiveLogin's leaves both empty |
| C. Record BankID's test environment and replay it                                                                                                                 | Real signatures                                                                                    | A recording signs one text, once, and needs a person with a phone for each new one                                                                                                                         |
| D. Our own, on Node's `crypto` (chosen)                                                                                                                           | Signs any text with a chain and an OCSP response that the `openssl` command accepts. No dependency | About 900 lines of ours, with their own DER writer, to keep in step with BankID's API                                                                                                                      |

## Decision

1. The simulator is `apps/e2e/src/bankid/`, and `apps/e2e/src/stack/bankid.ts` runs it in the local stack. It serves `/auth`, `/sign`, `/collect` and `/cancel` under `/rp/v6.0`, and a page that stands in for the BankID app. A request field it does not act out gets `invalidParameters` that names the simulator. `returnUrl`, `web` and `app` are the exceptions: they are checked and otherwise ignored.
2. A server that will use BankID reads `BANKID_API_URL` and `BANKID_ROOT_FILE`, so the simulator and BankID's test environment differ in settings only. BankID also asks for a client certificate, which the simulator doesn't.
3. Nothing it signs can pass as BankID's:
   - Each start makes a new root key, in memory only. Only the root certificate is written, to a temporary directory. A verifier that trusts BankID's root refuses everything the simulator signs.
   - "Fidant BankID simulator (NOT BankID)" is in every certificate's subject and, under the signature, in the relying party's name, the client's version and the device information.
   - The certificates carry BankID's policy for a test Mobile BankID, 1.2.3.4.25, and never one of production's, which start with 1.2.752.78.1.
4. It is never deployed. It listens on 127.0.0.1 with no setting for another address, the server's image admits nothing of `apps/e2e`, and no shipped package may import it. `server.test.ts` beside it checks all three.
5. It logs no order, because an order holds the text and personal numbers.
6. The tests check its signatures with `verify.ts`, which shares no code with what signs, and leaves certificates and OCSP to the `openssl` command.

## Consequences

- A production server must refuse a root that isn't BankID's production root. FID-10 and FID-27 decide how; the simulator can't enforce it.
- FID-10 puts the recording proxy that 0001 asks for between the server and `BANKID_API_URL`, so the leak checks see what the server sends BankID. Until then nothing records that traffic, and the server sends none.
- Not documented by BankID, so chosen here: an opened order lasts 3 minutes, a QR code is accepted for 2 seconds after its own, the OCSP response names certificates by SHA-1 and holds only the responder's certificate, and only an order that asked for a personal number counts as already in progress for that person.
- One signature made in BankID's test environment by a person with a phone would show whether the OCSP response matches. No public one was found. Do that before FID-11.
