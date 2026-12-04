Read by the `fidant-workflow:frontend-developer` agent as its repo notes, as this file stands at the merge base.

## Fidant specifics

- **Client-side invariants.** The Invariants section of `AGENTS.md` and the exceptions `docs/invariant-exceptions.md` lists say which data may go where. Flag file content, file names, file metadata or keys in `console.*`, error reports, fetch or WebSocket payloads, or a URL path or query; keys in `localStorage`, `sessionStorage`, IndexedDB or cookies; and routing code that moves the fragment into a path or query.
- **Fully local.** No CDN scripts, remote fonts, analytics or other third-party requests; assets ship in the Vite bundle. The server's CSP blocks remote resources and inline `<script>` and `<style>` blocks in production, even where the Vite dev server lets them through.
- **Preact 11, not React.** Hooks come from `preact/hooks`. Effects clean up listeners, timers, `RTCPeerConnection` and data channels, workers, and object URLs (`URL.revokeObjectURL`). `startTransition`, `useTransition` and `useDeferredValue` from `preact/compat` defer nothing.
- **Large files.** Files can be gigabytes. Read them in chunks (`Blob.slice` or `File.stream()`), never with one `arrayBuffer()` or `readAsDataURL` of the whole file. Respect data channel backpressure (`bufferedAmount` with `bufferedAmountLowThreshold`). Received data is written out as it arrives or collected as `Blob` parts.
- **Async failure paths.** Every promise from WebCrypto, WebRTC, fetch or file reads has a rejection path that reaches the user as a visible state, not "sending" forever.
- **Browser support.** WebCrypto needs a secure context, which is why the server runs HTTPS even locally. Feature-detect APIs not every browser has (for example `showSaveFilePicker`) and keep a fallback. Recipients often open links on phones.
- **TypeScript.** The strict base config applies (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `erasableSyntaxOnly`): no `enum`, `namespace` or constructor parameter properties.
- **Platform before packages.** A new package in `apps/web` is declared in its own `package.json` (pnpm is strict) and earns its weight in the built bundle.
- **Logic outside components.** Non-trivial pure logic (chunk framing, flow state, link parsing) lives in plain `.ts` modules that `node:test` can exercise. Shared transfer logic belongs in `packages/transfer`, which `apps/cli` uses too.
