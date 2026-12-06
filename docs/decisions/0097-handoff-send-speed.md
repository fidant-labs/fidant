# 0097: The send speed of a handed file

- Status: Proposed
- Date: 2026-12-06
- Linear: FID-698

This record amends 0085 (`0085-handoff-reads-the-file-in-ranges.md`), which stays Accepted. It changes nothing in what counts as a leak (0001 and the records that amend it).

## Context

- Since 0085, the send page reads a file handed over by `fidant --browser` from the command one range at a time: one loopback `GET /file` per 48 KiB chunk while sending, one after another, and one per 4 MiB slice while hashing. 0085 estimated that this caps a send near 50 MB/s, above what a WebRTC data channel usually carries, and chose no read-ahead on that estimate. Nobody had measured it.
- `sendFile` (`packages/transfer/src/send-file.ts`) reads a chunk, encrypts it and sends it, in turn. So the time a range request takes adds to every chunk's time rather than overlapping it.
- Each recipient's transfer reads its own ranges, so three recipients make three streams of requests, plus the hold, on the browser's six HTTP/1.1 connections to 127.0.0.1.

### How it was measured

- `apps/e2e/tests/send-speed.spec.ts`, which runs only with `FIDANT_E2E_SPEED=1` (`apps/e2e/README.md`, "Send speed"). It sends a 1 GB file to one and to three recipients, once picked on the send page and once handed over by `fidant --browser`, and times from the Download clicks to every recipient's confirmation. The checksum pass is not timed. The recipients count the bytes and keep none (`fakeSavePicker`), in Firefox too, so the numbers are the sender's.
- The spec removes the harness's request route from the sender's page, which would otherwise cost a round trip to Playwright for every range request. Requests and answers are still recorded and scanned for leaks.
- Sender and recipients run in one browser on one machine, which other work loaded too (load average 10 to 27), so the absolute MB/s say little. The ratio of handed to picked, run back to back, is the number that counts. The numbers leave out the Local Network Access prompt, which comes once per handoff from a public origin and not at all from the local stack.
- Machine: Apple M2 Pro, 32 GB, macOS 26.7.3, Playwright's Chromium and Firefox, 2026-12-06. Each engine ran twice.

### The numbers

MB/s for all recipients together, with handed divided by picked in brackets.

| Engine   | Recipients | Picked, run 1 | Handed, run 1 | Picked, run 2 | Handed, run 2 |
| -------- | ---------- | ------------- | ------------- | ------------- | ------------- |
| Chromium | 1          | 19.2          | 10.7 (0.56)   | 22.0          | 13.0 (0.59)   |
| Chromium | 3          | 21.2          | 10.4 (0.49)   | 21.1          | 9.0 (0.43)    |
| Firefox  | 1          | 21.6          | 12.2 (0.56)   | 17.8          | 19.2 (1.08)   |
| Firefox  | 3          | 16.2          | 7.1 (0.44)    | 23.0          | 13.1 (0.57)   |

A handed file went at about half the speed of the same file picked by hand, in both engines, and further behind with three recipients. Only one cell of eight came out even. The cap is not near 50 MB/s: with the recipients in the same browser, the range requests cost far more than 0085's estimate of 0.3 to 1 ms each.

## Options considered

| Option                                                                                                                    | For                                                                                                                                   | Against                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep one request per chunk                                                                                                | Nothing to build. The least memory                                                                                                    | Half the speed of a picked file                                                                                                                                           |
| Read-ahead in the page: one request fetches a window of up to 4 MiB, and each recipient's chunks come from its own window | One request per 4 MiB instead of about 85. Changes only `apps/web/src/lib/local-file.ts`; the command and `sendFile` stay as they are | Up to 4 MiB of the file in the page's memory per transfer under way, instead of 48 KiB. A window still stalls its transfer once while it is fetched                       |
| Read the next chunk while the current one is encrypted and sent, in `sendFile`                                            | Overlaps the request with the work                                                                                                    | Changes `packages/transfer`, which the command's own sender uses too. Still one request per chunk, and it helps only when a request is faster than encrypting and sending |
| Bigger chunks                                                                                                             | Fewer requests                                                                                                                        | The chunk size is part of the frames both senders and every recipient share (`MAX_CHUNK_BYTES`), so it would break released commands                                      |
