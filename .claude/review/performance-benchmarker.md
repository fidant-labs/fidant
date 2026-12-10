Read by the `fidant-workflow:performance-benchmarker` agent as its repo notes, as this file stands at the merge base.

## Fidant specifics

- **Transfer path memory.** Files are read in chunks (`Blob.slice` or `Blob.stream()`) and encrypted and sent per chunk. `file.arrayBuffer()` or `FileReader.readAsArrayBuffer` on a whole file holds all of it in memory. Incoming chunks go to a stream, a file handle or a `Blob` built from parts; appending by copying is quadratic in file size.
- **Backpressure.** A sender on a WebRTC data channel checks `bufferedAmount` and waits for `bufferedamountlow` (with `bufferedAmountLowThreshold` set). Messages stay within `RTCSctpTransport.maxMessageSize`.
- **WebCrypto.** `crypto.subtle` runs per chunk with one fixed chunk size. No synchronous loop over file bytes on the main thread.
- **Rendering.** Progress updates and Preact re-renders are throttled, not triggered once per chunk.
- **Server.** `apps/server` reads each static file whole with `readFile`, which is fine for built assets. Flag a diff that makes the server buffer or forward request bodies or transfer data without a size bound, or that adds synchronous work (`readFileSync`, `execFileSync`, CPU-heavy loops) on the request path.
- **Growth over time.** Maps, sets and listeners keyed by connection, peer or transfer are cleaned up when it ends; `RTCPeerConnection`s and data channels are closed.
- **Bundle size.** A new runtime dependency in `apps/web` adds to what every visitor downloads before a transfer starts. `apps/web/lighthouserc.json` holds the script budgets that `pnpm lighthouse` checks.
- **Invariants.** Timing, progress and debug output never logs or sends file content, file names, file metadata (size, type) or keys. No key in `localStorage`, IndexedDB or a cache, and plaintext is not persisted to skip re-encryption. Measuring needs no hosted monitoring service.

## Measurements

A measurement may be a short `node` script that times the changed function on synthetic data or reads `process.memoryUsage()`. It must write nothing inside the repository, so no build and no `pnpm start`.
