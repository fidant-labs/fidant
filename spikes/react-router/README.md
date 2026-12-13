# React Router on Preact spike (FID-693)

Throwaway code that asks whether the web client can swap its hand-made routing
(`apps/web/src/App.tsx`, `apps/web/src/lib/navigate.ts`) for React Router while
it stays on Preact, and what that costs in script size. Nothing here ships. It
imports apps/web's landing and Slack pages unchanged and renders them in small
variants, one per router.

Results, answers and the recommendation: [findings.md](findings.md).

Each variant has its own `<variant>.html` and builds into `dist/<variant>/`:

- `none`: the control. Picks the page by `location.pathname`, with no router and
  no compat import; links load a new page.
- `rr`: React Router 8.5.4 on preact/compat (`src/rr/`). A data router with an
  English and a Swedish route per page, the Slack page's code in a `lazy`
  route, `<ScrollRestoration>`, a fake transfer page (`src/kept.tsx`, a ticking
  counter) kept mounted outside the outlet once `/send` opens, and an error
  element that reloads after a failed page load unless a page is kept. A
  `resolveId` plugin swaps apps/web's `components/Link.tsx` for `src/rr/Link.tsx`,
  so the pages stay unchanged. The build prerenders `/` and `/apps/slack`
  (`src/rr/prerender.tsx`) into `index.html` and `apps/slack.html`, and the
  client hydrates them.
- `iso`: preact-iso 2.12.2 (`src/iso/`), no compat. `LocationProvider` and
  `Router` with the same English and Swedish routes, the Slack page in a `lazy`
  component, the same kept page outside the `Router`, and apps/web's own `Link`,
  unchanged. The build prerenders the same two pages with preact-iso's
  `prerender` (`src/iso/prerender.tsx`), and preact-iso's `hydrate` hydrates them.

## Build

```sh
pnpm --filter @fidant/spike-react-router bundle --mode none
pnpm --filter @fidant/spike-react-router bundle --mode rr
pnpm --filter @fidant/spike-react-router bundle --mode iso
pnpm --filter @fidant/spike-react-router exec vite preview --mode rr
```

## Check

```sh
pnpm --filter @fidant/spike-react-router check
pnpm --filter @fidant/spike-react-router check --build
```

`check.ts` builds each variant whose `dist/` is missing (every one with
`--build`), serves it with `vite preview` and runs its checks in Chromium,
Firefox and WebKit with Playwright's locally installed browsers (an engine
that won't launch is recorded as skipped). It writes one row per variant,
engine and check to `results/<date>-check.json`, with the versions, and prints
them as a table. The control, `none`, runs only the scroll and Forward checks,
with page loads in place of links. A failed check is a finding: the command
exits non-zero only when it crashes.

`pnpm check` at the root lints and typechecks this package; it has no `build`
or `test` script, so it builds nothing there.

## Measure

```sh
pnpm --filter @fidant/spike-react-router measure
```

`measure.ts` builds each variant twice, as shipped into `dist/<variant>/` and
with `SPLIT=1` into `dist/<variant>-split/`, where `vite.config.ts` puts the
router (React Router or preact-iso) and preact/compat with the shim in chunks
of their own. It serves each shipped build with `vite preview`, with
`Accept-Encoding` stripped because `vite preview` gzips otherwise, and runs
Lighthouse (the `lighthouse` package that `@lhci/cli` 0.16.1 uses, on
Playwright's Chromium) on `/`, `/apps/slack` and `/sv`. It reads
`resource-summary:script:size`, the number `apps/web/lighthouserc.json`
budgets, and fails when a script's size in Lighthouse differs from its file on
disk or its transfer looks compressed. It then builds apps/web, serves it with
apps/server on port 8444, as `pnpm lighthouse` does (the port must be free),
reads the same number for `/`, `/about`, `/apps/slack` and `/sv`, and projects
each router's delta over the control onto those pages against the
182000-byte budget, today and after FID-899 drops compat from apps/web. It
writes `results/<date>-sizes.json`, with raw, gzip (level 9) and brotli
(quality 11) sizes of each fetched script and of the split chunks, and prints
the tables. It takes about three minutes.

## Notes on React Router and compat

Seen on 2026-12-13 with preact 11.2.0, preact/compat as in that preact, and Vite 8.4.1.

- React Router 8.5.4 (latest) peers `react >=19.2.7` and imports `useOptimistic`
  from `react`, which preact/compat lacks. The build fails:
  `[MISSING_EXPORT] "useOptimistic" is not exported by ".../preact/compat/dist/compat.mjs"`,
  from `react-router/dist/production/lib/components.js:21`. RouterProvider calls
  it on every render and sets the optimistic state only with its
  `useTransitions` prop. With `react` aliased to `src/rr/react.js`, which
  re-exports compat and adds `useOptimistic = (state) => [state, noop]`, it
  builds, and by hand in Chromium the lazy Slack chunk, scroll on Back, the kept
  page, the language switch with Back, hydration and a failed load all work.
- React Router 7.18.7 (the maintenance line, peers `react >=18`) builds and
  passes the same checks with no shim. Its router code is 91.96 kB (30.81 kB
  gzip) against 8.5.4's 96.56 kB (32.10 kB gzip), split out by hand. The
  variant keeps 8.5.4 with the shim, the line that gets fixes; 7 is the fallback.
- pnpm installs React 19 for React Router's peer unless the package names
  `react` itself, so `react` and `react-dom` are `npm:@preact/compat@18.3.2`, as in
  apps/web. `pnpm peers check` then reports `react` and `react-dom` 18.3.2 as
  unmet (wanted >=19.2.7); the install still passes.
- The prerender needs `ssr.noExternal: ["react-router"]`, so Node's import of
  React Router gets the Vite aliases (the shim) rather than `@preact/compat`.
- `I18nProvider`'s language switch changes the address with
  `history.replaceState`, which React Router doesn't see: its location stays in
  the old language. The layout moves the router to the localized address with
  `navigate(..., { replace: true, preventScrollReset: true })` whenever the
  language or the location changes, which also covers Back to an entry made
  before a switch.
- React Router's `<Link>` renders its `to` as the `href`, so `src/rr/Link.tsx`
  renders a plain `<a>` and calls `useNavigate()`, which keeps a `to` that holds
  a key out of the DOM.
- The error element sits on a pathless route under the layout, so a failed load
  doesn't unmount the kept page. A route error on the root route would.
- `StaticRouterProvider` runs with `hydrate={false}`: the routes have no loaders,
  and its hydration data is an inline script the CSP would have to allow. The
  client resolves the matched route's `lazy` before it hydrates.
- Rolldown warns that the module-level `"use client"` in React Router's
  `index.js` may not be preserved; harmless here.

## Notes on preact-iso

Seen on 2026-12-13 with preact-iso 2.12.2 (peers `preact >=10 || >=11.0.0-0`
and `preact-render-to-string >=6.4.0`), no shim and no compat.

- apps/web's `Link` works unchanged: its `navigate()` pushes the entry and
  dispatches `popstate`, which `LocationProvider` listens to. But
  `LocationProvider` also handles every click on a same-origin `<a>` on the
  window, without checking `defaultPrevented`, so each click pushed a second
  entry, with the link's `href` rather than its `to`, and Back stayed on the
  same page. `scope={/(?!)/}`, a pattern no `href` matches, turns that handler off.
- Back restores scroll with no code: preact-iso scrolls to the top only after
  a push of its own, and the browser's own restoration (`history.scrollRestoration`
  is `auto`) puts back the scroll of an entry whose page has rendered by then,
  which a page whose code has loaded once does. FID-692's fix
  (`scrollRestoration = "manual"`, scrollY saved in `history.state`, restored
  after render) would sit in `Router`'s `onRouteChange`, which runs once the
  new route has rendered; it would matter for a page whose code is still loading.
- The language switch needs only a `popstate` listener added before
  `LocationProvider`'s, which moves an entry made before a switch to the current
  language's address, as App.tsx's `onPop` does. After the switch preact-iso's
  `url` stays the old language's, because `setLang` calls `history.replaceState`;
  the English and Swedish routes render the same components, so nothing shows it.
- preact-iso's `ErrorBoundary` never sees a page whose code failed to load:
  `lazy` and `Router` wait on the rejected promise with `then` alone, so
  `onError` doesn't run, the old page stays under the new address and the
  rejection goes unhandled. The variant handles the failure in the `lazy` load
  itself. It must not reload when the first page load fails, or each reload
  fails again; the check found that loop. A failed load stays failed until a
  reload, since `lazy` keeps its promise.
- The prerender is `locationStub(path)` and `prerender(<App />)`, which awaits
  the lazy route, and needs no `ssr.noExternal`. Its html ends in
  `<script type="isodata">`, a data block that runs nothing, which tells
  `hydrate` to hydrate rather than render. A suspended lazy route hydrates
  without replacing the prerendered markup.
