# 0148: The web client drops preact/compat

- Status: Accepted
- Date: 2026-12-13
- Linear: FID-899
- Features: pages

This record amends 0005 (`0005-shadcn-ui-on-preact.md`) and 0059 (`0059-native-menu-and-traces-panel.md`): read the parts of them that "Replacements" below lists with those replacements, from FID-899's merge. It changes no invariant and nothing in what counts as a leak.

## Context

- 0005 ran shadcn/ui and Radix on Preact through `preact/compat`, with `react` and `react-dom` aliased to it. 0059 removed Radix. After it, two imports kept compat on every page: a bare `import "preact/compat"` in `apps/web/src/App.tsx`, for its global option hooks, and `createPortal` in `apps/web/src/components/TraceDrawer.tsx`, which Preact 11 also exports from `preact`. The shadcn components imported `react` only for the type `React.ComponentProps`.
- Compat cost about 3 KB of script on every page, uncompressed, for no library that needs it.
- Compat's option hooks change every element, our own included (0005, "Compat is global"). On `main` at 04067c2f, none of those changes matters to the web client:
  - `onChange` becomes `onInput` only on text inputs and text areas; every `onChange` on an element is on a checkbox, a radio, a file input or a fieldset, where both behave alike.
  - `onFocus` and `onBlur` become `focusin` and `focusout`; the one `onBlur` is on an input itself.
  - Camel-case SVG attributes such as `strokeWidth` become dashed; the client writes them dashed already.
  - Numbers in a `style` object get `px`; the two `style` objects the client sets, in `LinkSteps` and `PageBar`, hold `%` strings.
  - `className` is copied to `class`. Preact sets `className` as a DOM property on HTML elements and as `class` on SVG ones, and no caller passes `class` to a shadcn component, which reads only `className` (0005).
  - Compat's other rules (`defaultValue` with a `value`, `download={true}`, `translate="no"`, `<select>` values, `onDoubleClick`, class components' `ref` and `defaultProps`) meet no code here.
- The prerendered pages built with and without compat differ only in the order of attributes, such as `class` on the SVG logo and `checked` on the radios of `/how/traces`.

## Options considered

| Option                              | For                                                         | Against                                                                     |
| ----------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------- |
| Keep compat (0059)                  | No change.                                                  | 3 KB on every page, and global rewrites of our own props that we don't use. |
| Drop compat and the `react` aliases | Smaller pages; props mean what Preact's docs say they mean. | A React library or a stock `shadcn add` needs compat back.                  |

## Decision

`apps/web` imports nothing from `preact/compat`, and has no `react` or `react-dom` alias in `vite.config.ts`, `tsconfig.json` or `package.json`. `TraceDrawer` takes `createPortal` from `preact`, and the shadcn components type their props with `ComponentProps` from `preact`.

### Replacements

- 0005's Decision reads: "`apps/web` uses shadcn/ui components on plain Preact, without `preact/compat` or Radix."
- 0005's "Resolution" no longer holds: nothing resolves `react`, `react-dom` or `react/jsx-runtime`.
- 0005's "Compat is global" reads: "Nothing loads compat. `onChange` on a text input fires on commit, as in the DOM; use `onInput` for every keystroke."
- 0005's "Hand edits to generated code" also lists: the components import `ComponentProps` from `preact`, not `react`.
- 0005's "Dependency review" reads: "A library that imports `react` needs a new record before it brings compat back."
- 0059's consequence on `preact/compat` staying in the bundle no longer holds.

## Consequences

- `shadcn add` generates code that imports `react`, which no longer resolves, so typecheck fails until the import is changed to `preact`'s `ComponentProps` like the others.
- Fields and menus behave as before; the e2e suite covers them.
