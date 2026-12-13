# React Router on Preact spike (FID-693)

Throwaway code that asks whether the web client can swap its hand-made routing
(`apps/web/src/App.tsx`, `apps/web/src/lib/navigate.ts`) for React Router while
it stays on Preact, and what that costs in script size. Nothing here ships. It
imports apps/web's landing and Slack pages unchanged and renders them in small
variants, one per router.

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

## Build

```sh
pnpm --filter @fidant/spike-react-router bundle --mode none
pnpm --filter @fidant/spike-react-router bundle --mode rr
pnpm --filter @fidant/spike-react-router exec vite preview --mode rr
```

`pnpm check` at the root lints and typechecks this package; it has no `build`
or `test` script, so it builds nothing there.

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
