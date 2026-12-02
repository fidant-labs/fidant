# 0054: A native menu and traces panel instead of Radix

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-604

This record supersedes 0038 and amends 0005. Read 0005's Decision and its consequences "No `asChild` or Radix `Slot`", "Hand edits to generated code", "No components that inject `<style>` at runtime" and "Bundle" with the replacements under Decision below.

## Context

- 0005 chose shadcn/ui with Radix primitives on Preact through `preact/compat`. On `main` at c092d96a, Radix served four things in `apps/web`: the footer's language and theme menus (`Choice` in `apps/web/src/ui.tsx`, a DropdownMenu), the Traces sheet (`TraceDrawer` in the same file, shadcn's Sheet on Radix Dialog), `Label` (Radix's Label) and `Badge` (Radix's `Slot`, for an `asChild` that 0005 rules out).
- 0038 lets the sheet and the menus run only non-modal, because their modal versions add a `<style>` element that the Content Security Policy blocks. Radix's scroll lock and `aria-hidden` on the page behind ship in the bundle for the modal path but never run, and the drawer's scrim and scroll lock are ours already.
- Radix was about 24 % of the web client's one script (FID-603). Every package in that script runs on the page that holds the keys.
- The platform covers what these two need. A `popover="auto"` element opened by a button's `popovertarget` sits in the top layer, closes on Escape and on a press outside, gives the focus back to the button when it closes with the focus inside, and takes the button as its anchor; the Popover API is in Chrome 116, Firefox 125 and Safari 17. CSS anchor positioning (`position-area`) places it against the button where the browser has it. A dialog panel that is never modal needs no platform feature beyond focus and key events.

## Options considered

| Option                                           | For                                                                                                                                            | Against                                                                                                                                                                                               |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep Radix (0005, 0038)                          | Stock shadcn code, with keyboard and screen-reader behaviour that many sites test.                                                             | About 30 KB of script, as CloudFront sends it, on every page, for two widgets, much of it for a modal path the CSP blocks.                                                                            |
| A native popover menu and our own panel (chosen) | The script shrinks by about 30 KB. The browser does the top layer, the dismissal and the focus return. No library runs in the page for either. | The menu's keyboard handling, the drawer's focus loop and the placement where anchor positioning is missing are our code, to keep working and to test in Chromium, Firefox and WebKit.                |
| Base UI, shadcn's other base, through compat     | Stock shadcn code again.                                                                                                                       | The same reliance on compat as Radix, and a new dependency to review, for the same two widgets.                                                                                                       |
| A `<dialog>` element for the traces panel        | Native dialog semantics; `showModal()` traps focus and makes the page behind inert.                                                            | From `lg` the panel sits beside the page and must leave it usable, so it can't be modal there. `show()`, the non-modal form, adds no focus loop or scrim, so the drawer's code stays ours either way. |

## Decision

`apps/web` uses no Radix. `radix-ui` leaves `apps/web/package.json`. 0005's Decision reads "`apps/web` uses shadcn/ui on Preact through `preact/compat`, without Radix", and shadcn's Alert, Badge, Button, Card, Input and Label stay.

- **The footer's menus.** `Choice` is a `popover="auto"` element with `role="menu"`, opened by its button's `popovertarget`, and placed above the button's end by `position-area`, flipped below when there is no room. Where `CSS.supports("position-area", "block-start")` is false, script places it once when it opens, through the element's `style` properties. The choices are `menuitemradio` elements with `aria-checked`, in a `role="group"` named by the menu's label. Enter, Space, ArrowDown or ArrowUp on the button open the menu on the checked choice. The arrow keys move and wrap, Home and End jump. Enter, Space or a click on a choice takes it, closes the menu and gives the focus back to the button. Escape closes it onto the button, and Tab closes it. A pointer open leaves the focus on the button, from where ArrowDown enters the menu.
- **The traces panel.** `TraceDrawer` renders its own element with `role="dialog"`, named by its heading. It is never modal. Below `lg` it is a drawer over the page with our scrim and the scroll lock in `apps/web/src/styles.css`. The focus moves to its Close button when it opens, Tab and Shift+Tab wrap inside it, and Escape, Close or a press on the scrim close it and give the focus back to the Traces button. Focus moved onto the page behind, by a screen reader or a click, closes it and stays where it went, except onto the Traces button. From `lg` it sits beside the page in `#traces-slot`, takes no focus when it opens, and lets Tab move on out of it; Close, the Traces button or Escape with the focus inside it close it.

0005's consequences read, from this record on:

- **No `asChild`.** No component here takes one, and Badge no longer imports Radix's `Slot`. To give a link a button's look, put `cn(buttonVariants(...))` in the link's `className`. Without the `cn` merge, a variant's border color loses to the base `border-transparent`.
- **Hand edits to generated code.** As in 0005, and: `label.tsx` renders a plain `<label>`, and `badge.tsx` has no `asChild` or `Slot`. `components.json` still names the `radix-nova` style, so `shadcn add` generates code for Radix: a component whose generated code imports `radix-ui` adds Radix back, and needs a new record first.
- **No `<style>` elements or `style` attributes at runtime.** The CSP (`default-src 'self'`, no `style-src`) blocks both, including a `style` attribute that script sets with `setAttribute`, but not style properties that script sets through CSSOM (https://www.w3.org/TR/CSP3/#directive-style-src). Script that must set a style sets it through the element's `style` properties, as the menu's placement does. A component or library that adds a `<style>` element or a `style` attribute when it opens or mounts needs a separate decision (a CSP nonce or a `style-src` change) first.
- **Bundle.** `class-variance-authority` and the `cn` helper add to the client bundle. Removing Radix took the landing page's script from 169,054 to 138,912 bytes at brotli level 5, as CloudFront compresses it, measured on builds of c092d96a and of the FID-604 pull request.

## Consequences

- The e2e test "the traces sheet and the theme menu open without a CSP violation" in `apps/e2e/tests/menu.spec.ts`, which 0038 added, stays, and now fails when our menu or panel adds a `<style>` element or a `style` attribute. A new widget that opens over the page adds a check like it.
- The keyboard and focus rules above are covered by the e2e tests "the footer menus work from the keyboard, and a pointer open leaves the focus on the button" and "Tab wraps inside the traces drawer, and moves on out of the panel beside the page", next to the older tests of the menus, the drawer's scroll lock, the scrim and going back. Pull requests run them in Chromium only, and the nightly in Firefox and WebKit too, so a fault in one of those two shows the next morning.
- Below `lg` the drawer is still not modal, as under 0038: the page behind is not inert or `aria-hidden`, so a screen reader's virtual cursor still reaches it.
- In a browser without the Popover API (before Chrome 116, Firefox 125 or Safari 17), the footer's menus don't open, so the theme and the language stay as they are.
- `preact/compat` stays: `TraceDrawer` uses its `createPortal`, the shadcn components import their types from `react`, and 0005's consequence "Compat is global" still holds. Dropping compat is a separate change.
