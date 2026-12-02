# 0038: A non-modal Sheet or DropdownMenu passes the CSP

- Status: Superseded by 0054
- Date: 2026-12-02
- Linear: FID-420

This record amends 0005. Read 0005's consequence "No components that inject `<style>` at runtime" with the replacement under Decision below.

## Context

- 0005 lists Dialog, Sheet and DropdownMenu among the components that add a `<style>` element when they open, and says they need a separate decision, such as a CSP nonce or a `style-src` change, before we use them. The Content Security Policy that the server (`apps/server/src/server.ts`) and the CDN's function (`apps/infra/edge/site.js`) send has `default-src 'self'` and no `style-src`, so the browser refuses an inline `<style>` element.
- Two Radix components on `main` pass `modal={false}`, and no record said why that is allowed, so the code read as breaking 0005:
  - The Traces button (`TraceDrawer` in `apps/web/src/ui.tsx`, FID-369) opens shadcn's Sheet (`apps/web/src/components/ui/sheet.tsx`), which is built on Radix Dialog.
  - The footer's language and theme menus (`Choice` in `apps/web/src/ui.tsx`) are Radix DropdownMenus.
- The `<style>` comes from `RemoveScroll` (`react-remove-scroll`, through `react-style-singleton`), which locks the page's scrolling. In `@radix-ui/react-dialog` 1.3.1, Radix renders it only inside the overlay, and renders the overlay only when the dialog is modal. In `@radix-ui/react-menu` 2.2.1, it wraps the content only when `disableOutsideScroll` is set, which only the modal content does. In both, `hideOthers` (`aria-hidden`), which hides the rest of the page from screen readers, runs only in the modal content, and sets attributes, not styles.
- In both modes, Radix's focus guards, `Presence`, `DismissableLayer`, the menu's `Popper` and the content's own `style` prop set styles through the element's `style` property (CSSOM). A CSP without `'unsafe-inline'` in `style-src` blocks `<style>` elements and `style` attributes, including one that script sets with `setAttribute`, but not style properties set from script through CSSOM (https://www.w3.org/TR/CSP3/#directive-style-src).
- A non-modal Radix dialog draws no overlay and locks no scrolling. Below `lg` the drawer covers the page, so `TraceDrawer` draws its own scrim, and `apps/web/src/styles.css` locks the page's scrolling while the sheet is open, both without inline `<style>`. A menu covers little of the page and needs neither.

## Options considered

| Option                                                  | For                                                                        | Against                                                                                                                                                                                                      |
| ------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Non-modal Sheet, our own scrim and scroll lock (chosen) | No CSP change. Stock shadcn and Radix code.                                | The drawer below `lg` is not modal: the page behind is not inert or hidden from screen readers. The scrim and the scroll lock are ours to keep working.                                                      |
| Modal Sheet with a CSP nonce for the `<style>`          | Stock modal behaviour: focus trapped, the page inert, Radix's scroll lock. | The server serves the pages today and the CDN from the cutover, so a nonce per response needs both to rewrite each page, and the app to hand it to `react-style-singleton` through `get-nonce`'s `setNonce`. |
| Modal Sheet with `style-src 'self' 'unsafe-inline'`     | Smallest change.                                                           | Weakens the CSP for every page against injected styles, for one component.                                                                                                                                   |
| A native `<dialog>` with `showModal()` instead of Radix | Modal with no injected style, as the safety-number dialog does.            | Not shadcn, and the wide screen's panel beside the page is not a modal dialog at all.                                                                                                                        |

## Decision

0005's consequence "No components that inject `<style>` at runtime" reads, from this record on:

- **No components that inject `<style>` at runtime, except a non-modal Sheet or DropdownMenu.** A component that adds a `<style>` element when it opens or mounts needs a separate decision (a CSP nonce or `style-src` change) first, because the CSP (`default-src 'self'`, no `style-src`) blocks inline `<style>` elements. Among them are a modal Dialog, AlertDialog, a modal Sheet, Drawer, Select, a modal DropdownMenu, a modal ContextMenu, a modal Popover and ScrollArea. shadcn's Sheet and Radix's DropdownMenu may be used only with `modal={false}`, which adds no `<style>`: where the sheet covers the page, the page draws its own scrim and scroll lock, without inline `<style>`.

The e2e test "the traces sheet and the theme menu open without a CSP violation" in `apps/e2e/tests/menu.spec.ts` opens the Traces sheet at a phone's width and at a wide one, and the footer's theme menu, and fails when the page reports a `securitypolicyviolation` event or logs a console error about the Content Security Policy.

## Consequences

- If `TraceDrawer`'s Sheet or `Choice`'s DropdownMenu drops `modal={false}`, or a Radix update adds a `<style>` to the non-modal path, that test fails in the engine the run uses. It opens only those two, so a new non-modal Sheet or DropdownMenu elsewhere adds a check like it.
- Below `lg` the drawer is not modal. Focus starts in it, Tab and Shift+Tab wrap inside it (Radix loops focus in a non-modal dialog too), and Escape or a press on the scrim closes it. The page behind is not inert or `aria-hidden`, so a screen reader's virtual cursor still reaches it, and focus moved there closes the drawer, except onto the Traces button, which Radix leaves out because it opened the drawer.
- Another Radix component on its non-modal path, other than a Sheet or a DropdownMenu, still needs its own record and a check like this one.
