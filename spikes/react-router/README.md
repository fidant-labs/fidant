# React Router on Preact spike (FID-693)

Throwaway code that asks whether the web client can swap its hand-made routing
(`apps/web/src/App.tsx`, `apps/web/src/lib/navigate.ts`) for React Router while
it stays on Preact, and what that costs in script size. Nothing here ships. It
imports apps/web's landing and Slack pages unchanged and renders them in small
variants, one per router.

Each variant has its own `<variant>.html` and builds into `dist/<variant>/`:

- `none`: the control. Picks the page by `location.pathname`, with no router and
  no compat import; links load a new page.

## Build

```sh
pnpm --filter @fidant/spike-react-router bundle --mode none
```

`pnpm check` at the root lints and typechecks this package; it has no `build`
or `test` script, so it builds nothing there.
