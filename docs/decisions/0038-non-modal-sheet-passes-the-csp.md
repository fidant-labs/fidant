# 0038: A non-modal shadcn Sheet passes the CSP

- Status: Accepted
- Date: 2026-11-29
- Linear: FID-420

This record amends 0005. Read 0005's consequence "No components that inject `<style>` at runtime" with the replacement under Decision below.

## Context

- 0005 lists Dialog and Sheet among the components that add a `<style>` element when they open, and says they need a separate decision, such as a CSP nonce or a `style-src` change, before we use them. The Content Security Policy that the server (`apps/server/src/server.ts`) and the CDN's function (`apps/infra/edge/site.js`) send has `default-src 'self'` and no `style-src`, so the browser refuses an inline `<style>` element.
- The Traces button (`TraceDrawer` in `apps/web/src/ui.tsx`, FID-369) opens shadcn's Sheet (`apps/web/src/components/ui/sheet.tsx`), which is built on Radix Dialog. It passes `modal={false}`. No record said why that is allowed, so the code read as breaking 0005.
- In `@radix-ui/react-dialog` 1.3.1, the `<style>` comes from `RemoveScroll` (`react-remove-scroll`, through `react-style-singleton`), which locks the page's scrolling. Radix renders it only inside the overlay, and renders the overlay only when the dialog is modal. `hideOthers` (`aria-hidden`), which hides the rest of the page from screen readers, also runs only in the modal content, and sets attributes, not styles.
- In both modes, Radix's focus guards and its `Presence` set styles through the element's `style` property (CSSOM). A CSP without `'unsafe-inline'` in `style-src` blocks `<style>` elements and `style` attributes in markup, not styles set from script through CSSOM (https://www.w3.org/TR/CSP3/#directive-style-src).
- A non-modal Radix dialog draws no overlay and locks no scrolling. Below `lg` the drawer covers the page, so `TraceDrawer` draws its own scrim, and `apps/web/src/styles.css` locks the page's scrolling while the sheet is open, both without inline `<style>`.

## Options considered

| Option                                                  | For                                                                        | Against                                                                                                                                                                                 |
| ------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Non-modal Sheet, our own scrim and scroll lock (chosen) | No CSP change. Stock shadcn and Radix code.                                | The drawer below `lg` is not modal: the page behind is not inert or hidden from screen readers, so focus can leave it with Tab. The scrim and the scroll lock are ours to keep working. |
| Modal Sheet with a CSP nonce for the `<style>`          | Stock modal behaviour: focus trapped, the page inert, Radix's scroll lock. | The pages are static files on the CDN, so a nonce per response needs the edge function to rewrite each page. `react-style-singleton` would also have to read the nonce.                 |
| Modal Sheet with `style-src 'self' 'unsafe-inline'`     | Smallest change.                                                           | Weakens the CSP for every page against injected styles, for one component.                                                                                                              |
| A native `<dialog>` with `showModal()` instead of Radix | Modal with no injected style, as the safety-number dialog does.            | Not shadcn, and the wide screen's panel beside the page is not a modal dialog at all.                                                                                                   |

## Decision

0005's consequence "No components that inject `<style>` at runtime" reads, from this record on:

- **No components that inject `<style>` at runtime, except a non-modal Sheet.** Dialog, AlertDialog, Drawer, Select, DropdownMenu, ContextMenu, a modal Popover, ScrollArea and a modal Sheet add a `<style>` element when they open or mount. The CSP (`default-src 'self'`, no `style-src`) blocks inline `<style>` elements, so these need a separate decision (a CSP nonce or `style-src` change) first. shadcn's Sheet may be used only with `modal={false}`, which adds no `<style>`: the page draws its own scrim and scroll lock where the sheet covers the page, without inline `<style>`.

The e2e test "the traces drawer opens without a CSP violation" in `apps/e2e/tests/menu.spec.ts` opens the Traces sheet at a phone's width and at a wide one, and fails when the page reports a `securitypolicyviolation` event or logs a console error about the Content Security Policy.

## Consequences

- A Sheet that drops `modal={false}`, or a Radix update that adds a `<style>` to the non-modal path, fails that test in the engine the run uses.
- Below `lg` the drawer is not modal. Focus starts in it and Escape or a press on the scrim closes it, but Tab can move focus to the page behind the scrim, and screen readers can still reach that page.
- Another component on Radix Dialog's non-modal path still needs its own record and a check like this one.
