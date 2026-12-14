# 0151: A router for the web client

- Status: Accepted
- Date: 2026-12-14
- Linear: FID-693
- Features: pages

## Context

### What is there

- `apps/web` routes by hand. `apps/web/src/App.tsx` and `navigate()` in `apps/web/src/lib/navigate.ts` do all of it:
  - **Route matching.** `routeOf` maps the address to a route, and `loadRoute` loads its texts and page code.
  - **Lazy page code.** The send, receive, submit, request and /how pages load with `import()` on first use.
  - **Back.** `navigate()` pushes an entry with `pushState(null)`, dispatches an untrusted `popstate` and scrolls to the top. App.tsx's `onPop` handles that event and a real Back or Forward the same way: it waits for `loadRoute`, then renders the page with `setPlace`.
  - **Failed load.** When a page's code fails to load, `onPop` reloads the page, unless a kept page may hold a transfer. Then it puts back the address of the page shown.
  - **Kept pages.** Once opened, the send, receive, submit and request pages stay mounted and `hidden`, so a transfer held in memory keeps running while another page shows.
  - **English and Swedish addresses.** Each language has its own addresses. Back to an entry made before a language switch shows the page in the current language, at its localized address.
  - **Links.** `Link` keeps same-site clicks in the app. The "back to transfer" pill's `Link` has a `to` that differs from its `href`, so the key stays out of the DOM.
  - **Prerender.** `apps/web/src/prerender.tsx` renders the public pages at build time.
- **Scroll is lost on Back (FID-692).** Scroll down the landing page, follow a link, press Back: the landing page comes back near the top. `onPop` renders only after `loadRoute` resolves, which is too late for the browser's own scroll restoration.
- **The convention.** AGENTS.md says: "`apps/web` is Preact 11 with Vite, not React or Next.js." A router that needs `react` changes what that line means in practice.
- **Compat.** 0005 runs React libraries on Preact through `preact/compat`, which is global: its option hooks change every element. 0148 (FID-899) drops compat from `apps/web` and says that a library that imports `react` needs a new record before it brings compat back.
- **Script budgets.** `apps/web/lighthouserc.json` allows 182 000 bytes of script per page, uncompressed, and 300 000 on `/how`, `/send` and `/apps/cli`.
- **The spike.** FID-693's spike, `spikes/react-router/`, routed apps/web's own landing and Slack pages with each router, checked the behaviour above in Chromium, Firefox and WebKit, and measured script sizes with Lighthouse. `spikes/react-router/findings.md` has every number below and how it was measured.

## Options considered

The page totals below project each router's measured cost onto apps/web's own pages (findings, Q2). apps/web's `/about` holds 141 990 bytes of script.

### A. React Router 8 on `@preact/compat`

- **Measured.** 8.5.4 fails the build: it imports `useOptimistic`, which compat lacks. A 3-line shim makes it work. Lazy routes, `<ScrollRestoration>` and the prerender work, and every check passed in all three engines. The router is 96 561 bytes raw (31 713 gzip). It puts every measured page 42–65 kB over the 182 000-byte budget: `/about` would hold 246 712 bytes on apps/web's 141 990, which ships no compat since 0148.
- **For.** A widely used router. Scroll restoration, lazy routes and a data API come with it.
- **Against.**
  - Every measured page goes over budget.
  - It needs the `useOptimistic` shim, which a later React Router release may outgrow.
  - React Router's `<Link>` renders `to` as the `href`, which would put a key into the DOM, so we keep our own `Link` over `useNavigate()`.
  - `navigate()` and every caller have to go through the router, or `<ScrollRestoration>` gives every entry the same key.
  - The language switch changes the address behind the router's back, so the layout has to navigate again on each switch.
  - It brings back compat, which 0148 removed, with its global changes to every element.
  - Kept pages, the language rule and failed-load handling stay our code.

### B. React Router 7 on `@preact/compat`

- **Measured.** 7.18.7 works with no shim. Its size was not measured by `measure.ts`, so no number is given.
- **For.** As A, without the shim.
- **Against.** As A, apart from the shim. Its size was not measured, but to fit the budget on `/about` its router would have to be about 65 kB smaller than 8.5.4's 96 561 bytes, which a release one major version older is unlikely to be. And 7.x is the maintenance line, so we would start on a version that is on its way out.

### C. preact-iso

- **Measured.** preact-iso 2.12.2 is 4 118 bytes raw (2 032 gzip) and needs no compat. Lazy routes and the prerender are built in. Every check passed in all three engines, Back restoring scroll among them, with no scroll code of ours. Every measured page stays at least 32 kB under the budget: `/about` would hold 149 628 bytes.
- **For.**
  - Small, and plain Preact, so the AGENTS.md convention and 0148 hold as they are.
  - Fixes FID-692 as a side effect: a route whose code has loaded renders at once on `popstate`, so the browser's own restore lands on a page of the right height.
  - apps/web's `Link` works unchanged.
- **Against.**
  - `LocationProvider` handles every same-origin click itself and pushed a second entry for each one. `scope={/(?!)/}`, a pattern no `href` matches, turns that off.
  - Its `ErrorBoundary` never sees a page whose code failed to load, so failed-load handling stays our code, in `lazy`, with a guard against reloading when the first page load fails.
  - Kept pages and the language rule stay our code too. The router's own address stays the old language's after a switch; nothing shows it, since both languages' routes render the same pages.
  - A migration of App.tsx's routing, with the e2e suite as its check.

### D. Keep the hand-made routing and fix FID-692 by hand

- **Measured.** Nothing in apps/web. The spike's control, with full page loads and no prerender, lost the scroll on Back unreliably: in two runs Chromium and WebKit lost it on some checks, and Firefox kept it.
- **For.** No new dependency, and App.tsx stays as it is. FID-692 describes the fix: set `history.scrollRestoration = "manual"`, save `scrollY` in the current entry before `navigate()` pushes, and scroll to it after `setPlace` renders, or to a `#hash` target.
- **Against.**
  - Scroll code of our own, on top of the routing we already own.
  - The findings suggest a smaller fix that is not checked in apps/web: render at once in `onPop` when the route's code has already loaded, so the browser's own restore works, as it does with preact-iso.

## Decision

C: the web client routes with preact-iso. React Router is not adopted: 8.5.4 puts every measured page over the script budget, 7.x is unlikely to be small enough to fit (B), and either brings compat back. FID-915 moved App.tsx's routing to preact-iso in the same pull request as this record, and AGENTS.md's "Preact 11 with Vite" convention names it.

What preact-iso replaces: following the address, loading each page's code before it shows, keeping the last page on screen meanwhile, and prerender. What stays our code:

- Route matching: `routeOf` picks the page for one default `Route`, because preact-iso's matcher reads an address such as `/r/` differently from the header and title. On a path with `//`, other than a receive or request link's, the app leaves the server's 404 page as it is: preact-iso can't parse one that starts with `//`, and trims `/send//` to `/send`, so it wouldn't see a move from there to `/send`.
- `onPop`, for what the router doesn't see: moves that change only the fragment, whether a move was a real Back or Forward, and the scroll-anchoring guard below. The language rule's listener is in `main.tsx`, added before the router's so the router reads the corrected address.

- apps/web's `Link`, with `LocationProvider scope={/(?!)/}` so preact-iso doesn't push a second entry for each click.
- Kept pages: the send, receive, submit and request pages stay mounted and `hidden` outside the router.
- The language rule: Back to an entry made before a switch moves it to the current language's address.
- Failed loads, in the `lazy` load and not in an `ErrorBoundary`: reload unless a kept page may hold a transfer, and never when the first page load fails.

## Consequences

- preact-iso adds about 4 kB of script to every page. In `pnpm lighthouse`, `/about`, the largest page under the 182 000-byte budget, loads 147 357 bytes. `/send`, which was already within 1 kB of its 300 000-byte budget, loads 300 913, so the budget it shares with `/how` and `/apps/cli` in `apps/web/lighthouserc.json` rises to 305 000.
- FID-692 closes with this change, but not through the router alone. App.tsx focused the new page's heading on every move, and on Back that focus scrolled an off-screen heading into view after the browser had restored the position. The focus now passes `preventScroll: true`. Firefox also restores the position while the old page is still in the DOM, and its scroll anchoring then moves it, so a real Back or Forward turns `overflow-anchor` off until the new page shows. An e2e test in `apps/e2e/tests/pages.spec.ts` checks the position after Back in all three engines.
- preact-iso's `lazy` hooks two of Preact's global options: one for forwarded refs and one for thrown promises. That is far narrower than compat's hooks, which 0148 removed, and nothing else in apps/web relies on those options.
- No React library comes back with this decision, so 0148 holds: a library that imports `react` still needs a record of its own.
- preact-iso's click handling and `ErrorBoundary` behave as the spike found in 2.12.2. A later version that changes either one is checked against the spike's `check.ts` before it is taken.
- FID-916 checks what apps/web shows when a page's code still fails after the reload, which the spike found likely blank in both routers.
- `spikes/react-router/` stays as the record of the measurements. Nothing in it ships.
