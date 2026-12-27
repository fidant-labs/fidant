# 0221: A changed answer starts over after a drop

- Status: Accepted
- Date: 2026-12-28
- Linear: FID-848
- Features: request, recovery, cli

This record amends 0109 (`0109-request-bundles.md`) and 0134 (`0134-cli-request-file-fields.md`), which stay Accepted. Read them with the rows under "Replacements".

## Context

- After a lost connection the recipient continues what it kept when the new META equals the old one in every field: `name`, `size`, `type`, `chunkSize` and `from` (`sameMeta` in `packages/transfer/src/receive-file.ts`).
- Every answer is a bundle, so `name` and `type` are constants, and apart from the sender's name only the bundle's size tells one answer from another.
- Swapping two files between fields keeps the manifest's length and the items' total. So does any other change that keeps both, such as another file of the same size with a name and type of the same length. The recipient then continued the old answer with the new one's bytes, and the checksum failed at the end. Nothing wrong was saved.
- The submit page's Remove lets its user change the answer and submit again with the same key, which the requester's pin accepts. `fidant submit` sends one answer per run, and a new run has a new key. The send page locks what it sends while a link is listed, and a new link has a new secret. So only the submit page can send a changed answer to a recipient that kept a part.
- The two sides can be different releases: a released `fidant request`, or a requester's page opened before a release, meets today's submit page.

## Options considered

| Option                                                                                                           | For                                                                                            | Against                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. A hash of the manifest or an answer ID in META                                                                | Says directly which answer it is.                                                              | `parseMeta` refuses a META with an unknown key, so it needs a new `FRAME_VERSION` and `MINIMUM_CLI`.                                                          |
| B. Compare the transfer ID in INIT                                                                               | It is on the wire already.                                                                     | It is new for every attempt, since the file key comes from it. Reusing one per answer changes how keys are derived, and released recipients don't compare it. |
| C. A smaller `chunkSize` for a changed answer                                                                    | Every recipient compares it already.                                                           | The CHUNK frames' size shows on the network and to the relay, so it says that the answer changed.                                                             |
| D. The recipient starts over after a checksum error                                                              | Would also help with an older submit page.                                                     | The whole answer is sent before the error shows, and an answer that really was damaged is sent again too.                                                     |
| E. The submit page gives each changed answer a size it hasn't sent before, with spaces after the manifest's JSON | Every recipient already compares the size and already reads such a manifest. No frame changes. | The size has to be compared with every answer the page sent, not only counted up.                                                                             |

## Decision

Option E.

1. The submit page remembers the size of each bundle it submitted, in memory, until it closes. A new bundle whose size is one of them gets as many spaces after the manifest's JSON as it takes to reach a size that isn't (`usedSizes` of `bundleSource`). The manifest's length counts the spaces.
2. META's size then differs, so the recipient discards the part and the offer starts from zero, as for any other offer (0133 point 4). The checksum still covers the whole answer.
3. An answer submitted again without a change is the same bundle, so it still continues.
4. The recipient's code, `FRAME_VERSION` and `MINIMUM_CLI` don't change.

### Replacements

| Record | Where it says                                                                                                                                              | Read                                                                                                                        |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 0109   | Point 2: "the manifest, UTF-8 JSON `[[name, type, size], ...]`"                                                                                            | The same, with spaces after it when the submit page already sent another answer of that size (0221).                        |
| 0134   | Consequences: "Accepted limit: after a lost connection, the CLI can't tell an answer with the same files swapped between fields from the one that dropped" | No longer so with a submit page from this release on. One opened before it still ends that way until it is reloaded (0221). |

## Consequences

- Swapping the files after a drop starts the answer over, in `fidant request` and on the request page, also in releases from before this one.
- A user who picks the same file again, or changes a field and changes it back, starts over too: the page doesn't compare answers.
- The spaces are inside the encrypted bundle. One space can move the padded size to the next step, as one more byte of a file can. The sizes are written nowhere, and nothing new is sent in clear or logged, so the leak model doesn't change.
- Accepted limit: the spaces show the recipient that another answer of the same size was submitted before this one, also when that one never reached them. They say nothing of what it was.
