# 0037: The leak detector's accepted gaps

- Status: Accepted
- Date: 2026-11-29
- Linear: FID-275
- Features: leaks

This record amends 0001 (`0001-e2e-tests-and-leak-model.md`) and 0027 (`0027-nightly-large-files-and-egress-block.md`). Read them with the replacements under Decision.

## Context

- FID-57 reviewed the leak detector in `apps/e2e/src/leaks/` against 0001's "Encodings and windows" and fixed what it found. It left five places where the code finds less than 0001 says, and one where it finds more. This record says which of them stay and why.
- **Base64 past 64 KiB.** `needles.ts` gives each secret base64 and base64url needles at all 3 alignments, but only over its first 64 KiB (`base64MaxBytes`). Past that, only the haystack decoder finds base64. It decodes runs of 22 or more base64 characters, at each of their 4 character offsets. Once aligned, a run must still hold 16 whole bytes, so a fragment needs 22 to 25 characters, depending on where it starts in a 4-character group. A shorter fragment past the first 64 KiB is missed, though 0001's window is 20 characters.
- FID-57's plan measured the cost of base64 needles over every window, with 8 canaries of 17.6 MiB in all:

  | Base64 needles over                  | Needle build | Memory added |
  | ------------------------------------ | ------------ | ------------ |
  | The first 64 KiB of each secret      | 158 ms       | 216 MiB      |
  | Every window, files of 4 MiB or less | 384 ms       | 467 MiB      |
  | Every window, every file             | 1.25 s       | 1.8 GiB      |

  Scan time did not change. Global teardown's sweep builds one table for every test's secrets, and its needle table was projected to grow from 0.4 GB to 1.6 GB.
- The large-file samples of 0027 are about 92 MiB together. At about 105 bytes of index per byte with base64 over every window, they alone would need about 9 GiB.
- The nightly runs on GitHub's `ubuntu-latest` runner for a public repository, which has about 16 GB of memory: `free -m` printed a total of 15983 in run 46136007713. The pull request suite runs `pnpm e2e` on the same kind of runner, and on developers' machines.
- **Sizes inside long tokens.** Size check (i) ignores a decimal match inside a long token-like run (`blobRun` in `scan.ts`): 24 or more letters and digits around it, or 24 or more base64 characters of mixed case glued to letters or digits on both sides. Hex and base64 text hold runs of 6 or 7 digits by chance, so without the rule the check would fail at random. The cost is that a size inside such a token, such as `uploadSession...N...`, is missed.
- **Corrupt compressed streams.** The decoder finds gzip, zlib and zstd streams by their magic bytes. Random bytes and ciphertext hold those bytes often, and what follows them is not a stream. `inflate` in `decode.ts` decodes such a stream up to the damage and raises no `limit` finding. A real stream that is damaged is then scanned only up to the damage, with no sign that the rest was not.
- **zstd cut short.** A zstd stream that is cut off yields only its complete blocks, so up to one block, 128 KiB at most, before the cut is not scanned. That is how the format works: a block can't be decoded before it is complete.
- **Mixed-case names in base64.** Name and type tokens match in any case as text. Their base64 needles cover the token as generated (lowercase) and in uppercase only, because each case pattern encodes differently. The decoder matches decoded base64 in any case, but only in a run long enough to decode, as above. So a token in mixed case, in a base64 fragment shorter than that, is missed.
- **Key needles beyond 0001.** 0001 asks for each key's bytes and its literal fragment string. `keySecrets` in `needles.ts` also searches every byte value a key string decodes to as hex, base64url or base64, the SHA-256 of each, and the SHA-256 of each of the key's text forms, alone and after `#`. That finds more than 0001 asks and is not a gap.
- 0001's "Haystack decoding" says depth 2 and runs of 24 or more characters. The code decodes to depth 3, base64 and base64url runs of 22 or more characters and hex runs of 32 or more. Hex needles are not built: hex runs are decoded at both nibble offsets instead, and 32 hex characters are one 16-byte window.

## Options considered

### Base64 past 64 KiB

1. **Keep the cap everywhere.** No cost. Fragments of 20 to 24 characters past 64 KiB stay unseen on every run.
2. **Every window on every run.** Closes the gap on pull requests too. Each needle build takes about 1.1 s more and 1.6 GiB more memory, and the sweep's table about 2 GiB more (measured under Consequences). `pnpm e2e` gets slower on every pull request and every developer's machine.
3. **Every window in the nightly only.** The nightly's runner has the memory, and the night has no one waiting on it. Pull requests stay as fast as they are.

### The other gaps

- **Sizes inside long tokens.** Dropping `blobRun` would make the check fail at random on hex and base64 text. A narrower rule needs a model of which tokens can hold a size, which no leak has called for.
- **Corrupt compressed streams.** A `limit` finding for each would fail most tests, on false magic bytes in ciphertext. Telling a damaged real stream from a false one needs more than the bytes.
- **zstd cut short.** The format gives no way to decode part of a block.
- **Mixed-case names in base64.** A needle per case pattern is out of reach: up to 2^16 patterns per token. Matching base64-decoded bytes in any case for short fragments is possible, but needs a decoder for runs shorter than a window, and it is left as a follow-up.

## Decision

Option 3 for base64 past 64 KiB. The other gaps are accepted as they are, for the reasons above.

### Base64 in the nightly

- `FIDANT_E2E_LEAK_FULL=1` gives each secret that is not a large-file sample, and is 16 MiB or less (`fullBase64MaxBytes`), base64 and base64url needles over its whole length. A longer secret keeps the 64 KiB cap, so one large secret added later can't exhaust memory. The ceiling is per secret, not for the whole table. Every content secret but the samples is just over 8 MiB at most today (8 MiB and 321 bytes in `delivery.spec.ts`).
- The large-file samples keep the 64 KiB cap with the knob on: over every window they would need about 9 GiB of index. Each sample carries `sample: true`, through the registry too.
- `.github/workflows/nightly.yml` sets the knob in all three jobs and passes it through to the test user. `apps/e2e/src/workflows.test.ts` fails when it doesn't, or when `ci.yml` sets it. Global setup prints a line when it is on.
- Pull request runs keep the cap, and so does `pnpm e2e` unless the knob is set.

### Replacements to 0001

- "Haystack decoding": reads "Content encodings (gzip, zlib and zstd found by their magic bytes, brotli and deflate when the capture's `Content-Encoding` names them), MIME transfer encodings and RFC 2047 words, JSON string unescaping, percent and form encoding, UTF-16 runs, and recursive decoding (depth 3) of base64 and base64url runs of 22 or more characters, at each of their 4 character offsets, and of hex runs of 32 or more characters, at both nibble offsets. The raw haystack is scanned too. A corrupt compressed stream is scanned up to the damage and raises no `limit` finding. A zstd stream cut short loses up to one 128 KiB block before the cut."
- "Byte needles (C, K, S)": reads "Raw; base64 and base64url, unpadded, at all 3 alignments, over the secret's first 64 KiB, or over its whole length with `FIDANT_E2E_LEAK_FULL=1` when it is not a large-file sample and is 16 MiB or less. Hex in either case, Postgres bytea hex included, and base64 past those bytes are found by haystack decoding only."
- "Text needles": "base64 and base64url of the UTF-8" reads "base64 and base64url of the UTF-8, and for name and type tokens, of the token as generated and in uppercase only".
- "Fragment secret": reads "Also the literal string, any 20 characters of it. Each key is also searched as every byte value its string decodes to as hex, base64url or base64, the SHA-256 of each, and the SHA-256 of each text form of it, alone and after `#`."
- "Windows": reads "Any 16-byte window of a byte needle: 32 hex characters, or the 20 fully determined base64 characters (120 bits) at any alignment where the secret has base64 needles. Past those bytes, a base64 window is found only in a run of 22 to 25 characters, depending on where it starts in a 4-character group."
- "File size", assertion (i): "N never appears as a whole numeric token" reads "N never appears as a whole numeric token, except a decimal inside a long token-like run as `blobRun` in `apps/e2e/src/leaks/scan.ts` defines it".
- "Indexing cost", as 0027 replaced it: reads "The PR suite indexes every window of files of a few MiB, just over 8 MiB at most today, as raw bytes, and their base64 windows in the first 64 KiB. The nightly also indexes their base64 windows over the whole file. The nightly's sampled bytes are as under Large files in 0027."

### Replacements to 0027

- "The loopback-only user": the list `PATH`, `HOME`, `LANG`, `CI`, `PLAYWRIGHT_BROWSERS_PATH`, `FIDANT_E2E_BROWSER` and `FIDANT_E2E_LARGE` reads the same with `FIDANT_E2E_LEAK_FULL` added.
- "Large files": "so the check finds any 16-byte window inside a sample" reads "so the check finds any 16-byte window inside a sample, except a base64 fragment past the sample's first 64 KiB that is too short for haystack decoding".
- "Replacements to 0001", "Commands": "`FIDANT_E2E_LARGE=1` in the Chromium job" reads "`FIDANT_E2E_LARGE=1` in the Chromium job and `FIDANT_E2E_LEAK_FULL=1` in every job".

## Consequences

- A pull request's code gets base64 needles over every window only from a nightly run: the first night after it merges, a run dispatched by hand on its branch, or the run on a pull request that changes `nightly.yml`.
- A nightly needle build takes up to a few seconds longer and up to about 1 GiB more memory for one test's files. The sweep's table holds every test's secrets: about 32 MiB of non-sample content and 92 MiB of samples in the Chromium job, measured with `buildNeedles` on random bytes of those sizes at 3.9 GiB of memory with the knob and 1.8 GiB without, within the runner's 16 GB. The sweep runs after the stack and browsers have stopped. About three to four times as much registered content would need an overall budget. If a night runs out of memory, the knob is the first thing to check: the log of each job's suite step says when it is on.
- A base64 fragment of a large-file sample past its first 64 KiB, too short for haystack decoding, stays unseen on every run.
- A possible follow-up closes the mixed-case gap: match base64-decoded name and type tokens in any case, in fragments too short to decode today.
- A new secret over 16 MiB that is not a sample keeps the cap.
