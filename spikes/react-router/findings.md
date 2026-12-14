# React Router on Preact spike findings (FID-693)

- Date: 2026-12-14
- Linear: FID-693
- Code and how to run it: `README.md` in this directory
- Raw results: `results/2026-12-14-check.json` (behaviour) and `results/2026-12-14-sizes.json` (script sizes)

These findings recommend. They change no shipped code: `apps/` and `packages/` are unchanged. `docs/decisions/0152-web-client-router.md` decides: preact-iso. Follow-ups lists the issues that would carry out the recommendation.

## How it was measured

One laptop: MacBook Pro, Apple M2 Pro, macOS 26 (Darwin 25.6.0). Node 26.10.0, preact 11.2.0, `@preact/compat` 18.3.2 as the `react` alias, react-router 8.5.4 (7.18.7 also tried), preact-iso 2.12.2, Vite 8.4.1, Lighthouse 13.6.0, Playwright 1.65.2 with Chromium 159.0.8154.6, Firefox 159.0 and WebKit 27.2. Everything ran on loopback.

- **Three variants** render apps/web's own `LandingPage` and `SlackPage`, unchanged:
  - `none`, the control: picks the page by `location.pathname` and renders after a top-level `await` of the texts. No router, no compat, no prerender. Links are full page loads.
  - `rr`: React Router 8.5.4 on `@preact/compat`. Data router, lazy Slack route, `<ScrollRestoration>`, prerendered `/` and `/apps/slack`.
  - `iso`: preact-iso 2.12.2, no compat. Lazy Slack route, prerendered `/` and `/apps/slack`.
- **Only deltas count.** The spike pages have no `Header`, `Footer` or `App`, so a variant's own size says nothing about apps/web. A router's cost is its variant minus `none`, projected onto apps/web's own numbers.
- **Behaviour** is `check.ts`: Playwright, three engines, one row per variant, engine and check.
- **Size** is `measure.ts`: Lighthouse's `resource-summary:script:size`, the number `apps/web/lighthouserc.json` budgets, plus raw, gzip (level 9) and brotli (quality 11) of each script from `node:zlib`.
- **The compression trap.** `vite preview` gzips text responses, while apps/server and `pnpm lighthouse` send none, so the first readings were too small. `measure.ts` strips `Accept-Encoding` in a preview middleware, and fails when a script's size in Lighthouse differs from its file on disk or its transfer looks compressed.

## Answers to the issue's questions

### Q1. Does React Router work on `@preact/compat`, with lazy page code and `<ScrollRestoration>`?

Yes, with a shim or on the maintenance line, and only with our own `Link`.

- **8.5.4 (latest) fails the build.** It imports `useOptimistic`, a React 19 hook that compat lacks:
  `[MISSING_EXPORT] "useOptimistic" is not exported by ".../preact/compat/dist/compat.mjs"`, from `react-router/dist/production/lib/components.js:21`.
- **A 3-line shim makes it work.** `src/rr/react.js` re-exports compat and adds `useOptimistic = (state) => [state, noop]`. RouterProvider calls the hook on every render but sets optimistic state only with its `useTransitions` prop, which stays off.
- **7.18.7 works with no shim**, but it is the maintenance line. `measure.ts` didn't measure its size; a hand split earlier is not in the results, so no number is given.
- **Install and build warnings.** `pnpm peers check` reports `react` and `react-dom` 18.3.2 as unmet (wanted >=19.2.7); the install passes. Rolldown warns that React Router's module-level `"use client"` may not be preserved; harmless.
- **The prerender needs `ssr.noExternal: ["react-router"]`**, so Node's import of React Router gets the aliases and the shim.
- **React Router's `<Link>` can't be used.** It renders its `to` as the `href`, which would put a key into the DOM. `src/rr/Link.tsx` renders a plain `<a>` and calls `useNavigate()`.
- **`navigate()` must be rewritten too.** It pushes an entry with `pushState(null)` and dispatches an untrusted `popstate`. React Router would read that as a POP with key `"default"`, so `<ScrollRestoration>` would give every entry the same key. Every link and `navigate()` call has to go through the router instead.
- **`setLang` goes behind the router's back.** `I18nProvider` switches the address with `history.replaceState`, which React Router doesn't see. The layout moves the router to the localized address with a `replace` navigate whenever the language or the location changes.
- **What works:** lazy routes (the Slack chunk loads only on navigation), `<ScrollRestoration>`, and a prerender with `createStaticHandler` and `StaticRouterProvider` that hydrates with no console error. It runs with `hydrate={false}`, so there is no inline hydration data script for the CSP to allow; the client resolves the matched route's `lazy` before it hydrates.

### Q2. How much does it add to each page's scripts?

`results/2026-12-14-sizes.json`. Lighthouse script bytes, uncompressed, as the budget counts them. They include each response's headers, so the glue figures below do too.

| Page          |    none |      rr |     iso | rr − none | iso − none |
| ------------- | ------: | ------: | ------: | --------: | ---------: |
| `/`           |  80 812 | 179 390 |  82 311 |    98 578 |      1 499 |
| `/apps/slack` | 102 752 | 207 474 | 110 390 |   104 722 |      7 638 |
| `/sv`         |  81 880 | 180 458 |  83 379 |    98 578 |      1 499 |

The router alone, from the `SPLIT=1` builds, in bytes:

| Chunk                       |    Raw |   Gzip | Brotli |
| --------------------------- | -----: | -----: | -----: |
| React Router 8.5.4          | 96 561 | 31 713 | 28 116 |
| preact/compat with the shim |  4 070 |  1 930 |  1 750 |
| preact-iso                  |  4 118 |  2 032 |  1 809 |

Projected onto apps/web at this commit, which ships no compat since FID-899, against the 182 000-byte budget: apps/web's Lighthouse bytes plus the router's `/apps/slack` delta, for every page. That is the like-for-like delta: the routed variants load the Slack page lazily, while `none` and apps/web hold it in the main script, so the `/` and `/sv` deltas miss that chunk. rr's delta includes the compat chunk, since apps/web no longer has it.

| Page          | apps/web (baseline) |      rr |     iso |
| ------------- | ------------------: | ------: | ------: |
| `/`           |             119 923 | 224 645 | 127 561 |
| `/about`      |             141 990 | 246 712 | 149 628 |
| `/apps/slack` |             141 990 | 246 712 | 149 628 |
| `/sv`         |             120 991 | 225 713 | 128 629 |

React Router puts every measured page 42–65 kB over the budget (42 645 bytes on `/`, 64 712 on `/about`). preact-iso keeps every one at least 32 kB under (32 372 bytes on `/about`).

The deltas include the spike's own glue (layout, kept page, error handling, rr's `Link`): the `/apps/slack` delta less the router chunks leaves 4 091 bytes for rr and 3 520 for iso. So the projection is a little high for both, by far less than either one's distance from the budget.

### Q3. Can these keep working on top of it?

Every check passed for rr and iso in Chromium, Firefox and WebKit (`results/2026-12-14-check.json`). The control `none` failed the scroll check in Chromium for `backScroll` and in WebKit for `backScrollSlack`; see Q4.

| Keeps working                 | Check                     | rr                                                                         | iso                                                                     |
| ----------------------------- | ------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Kept page in the background   | `kept`                    | Rendered in the layout outside `<Outlet>`, `hidden` by path                | The same, outside `<Router>`                                            |
| Links stay in-app             | `lazy`, `forward`         | Own `Link` over `useNavigate()`; `to` ≠ `href` kept                        | apps/web's `Link` unchanged, with `LocationProvider scope={/(?!)/}`     |
| English and Swedish addresses | `langBack`                | `replace` navigate to the localized address on language or location change | A `popstate` listener before `LocationProvider`'s, as App.tsx's `onPop` |
| Prerendered pages             | `prerender`               | `createStaticHandler` and `StaticRouterProvider`, `hydrate={false}`        | preact-iso's `prerender` and `hydrate`                                  |
| Failed page code reloads      | `failNotKept`, `failKept` | `errorElement` on a pathless route under the layout                        | In `lazy`'s own rejection handler, with a guard for the first load      |

- **Kept page.** In both, the fake transfer page mounts once `/send` opens and keeps ticking while the Slack page shows. In rr the error element sits on a pathless route under the layout; on the root route it would unmount the kept page.
- **Links.** Today `Link` keeps same-site clicks in-app, and the "back to transfer" pill's `Link` has a `to` that differs from its `href`, so the key stays out of the DOM. Both routers keep that, but only with our own `Link`. preact-iso's `LocationProvider` also handles every same-origin click itself, without checking `defaultPrevented`, so each click pushed a second entry, with the `href` rather than the `to`, and Back stayed put. `scope={/(?!)/}`, a pattern no `href` matches, turns that off.
- **Languages.** Both pass `langBack`, which asserts that after a switch to Swedish and Back the address is `/sv`, `<html lang>` is `sv`, the nav links are Swedish and the page's `main h1` is the Swedish landing page's title. In iso, the router's own `url` stays the old language's after `setLang`, but the English and Swedish routes render the same components, so nothing shows it.
- **Prerender.** Both serve the `h1` in the html and hydrate without replacing it, with no console error.
- **Failed load.** Both reload once when nothing is kept and stay on the kept page when one is. iso took more: its `ErrorBoundary` never sees a page whose code failed to load, because `lazy` and `Router` wait on the rejected promise with `then` alone, so the variant handles it in `lazy`. And it must not reload when the very first page load fails, or each reload fails again; the check found that loop.
- **Open caveat.** `failNotKept` checks only that the page reloads once. The reloaded page likely stays blank while the chunk keeps failing. That is from reading the code, not checked.

### Q4. Which other routers are worth comparing?

- **preact-iso, history router** (measured above): about 4 kB raw, no compat, lazy and prerender built in. Keep-alive, the language rule and failed-load handling stay our code.
- **preact-iso, `preact-iso/router/navigation-api`** (on paper only): leaves scroll to the browser, but works only where the Navigation API does.
- **FID-692's hand fix**: `history.scrollRestoration = "manual"`, `scrollY` saved in the history entry, restored after `setPlace`. No new dependency.

The scroll checks bear on that choice:

| Variant | Back restores scroll (`backScroll`, `backScrollSlack`) |
| ------- | ------------------------------------------------------ |
| none    | Unreliable: see below                                  |
| rr      | All three engines                                      |
| iso     | All three engines                                      |

The control does full page loads and renders only after a top-level `await`, with no prerender, so the browser's restore can land before the page has its height. It was unreliable across two runs: on 2026-12-13 Chromium and WebKit landed at 0 on both checks and Firefox restored both; on 2026-12-14 (the results file kept) Firefox restored both, Chromium lost `backScroll` only and WebKit lost `backScrollSlack` only. That is a race, not a rule. preact-iso restores it with no scroll code at all: a route whose code has loaded once re-renders synchronously on `popstate`, so the browser's own `scrollRestoration = "auto"` lands on a page of the right height.

Hypothesis for FID-692, not checked in apps/web: App.tsx's `onPop` renders only after `loadRoute(...).then(setPlace)` (around line 390), a later task than the browser's restore, so the restore lands before the page it belongs to has rendered. If that holds, rendering synchronously when the route's code is already loaded may fix most of FID-692 without saving `scrollY`.

## Recommendation

Don't adopt React Router.

- It puts every measured page 42–65 kB over the 182 000-byte budget.
- It brings compat back, which FID-899 removed from apps/web and which record 0148 says needs a record of its own.
- It needs the `useOptimistic` shim on 8.x, or the maintenance line 7.x.
- `Link` and `navigate()` get rewritten anyway, and the language switch needs a workaround.

If we adopt a router, preact-iso is the one worth adopting: about 4 kB, no compat, prerender and lazy built in, and Back restores scroll in all three engines. Keep-alive, the language rule and failed-load handling stay our code either way. The record decides.

## Follow-ups

- FID-915: move apps/web's routing to preact-iso, as record 0152 decides.
- FID-692: fixed with FID-915. The hypothesis above was only part of it: App.tsx's focus on the new page's heading scrolled it back up (record 0152, Consequences).
- FID-916: a reload whose page code still fails likely leaves a blank page; check apps/web too.
