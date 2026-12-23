# 0175: The app loads a page before the router gets its address

- Status: Accepted
- Date: 2026-12-23
- Linear: FID-969
- Features: pages

This record amends 0153 (`0153-web-client-router.md`): read the sentences of it that "Replacements" below lists with that replacement, from FID-969's merge.

## Context

0153 left two jobs to preact-iso: loading a page's code before it shows, and keeping the last page on screen meanwhile. Its Router keeps one previous page. When someone clicks a second link before the first page has loaded, the previous page is the one that never showed, so the screen is empty until the second page has loaded. FID-966 found the same empty screen when the app is drawn again during a load, and stopped those draws from reaching the Router.

## Options considered

- **A. Load the page first, then give the Router the address (chosen).** `Routed` in `apps/web/src/App.tsx` preloads the view and then passes the address on through `LocationProvider.ctx`, which preact-iso exports. The Router never waits for a page, so it never needs its previous one. It also covers FID-966, whose workaround goes. About 20 lines and 171 bytes.
- **B. Drop the Router and draw the page ourselves.** What it still does, scrolling to the top after a link and telling the app that the page changed, takes a few lines. But it reads a field that preact-iso's types leave out, and it undoes more of 0153 than this fault needs.
- **C. Leave it.** It takes a slow connection and two quick clicks. The empty screen looks broken when it happens.

## Decision

A.

### Replacements

| Record | Where it says                                                                                                         | Read                                                                                                                                            |
| ------ | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 0153   | "Decision": preact-iso replaces "loading each page's code before it shows, keeping the last page on screen meanwhile" | Our code does both, in `Routed`. preact-iso still follows the address, swaps the pages, scrolls to the top after a link and helps the prerender |

## Consequences

- The last page stays on screen until the newest one clicked has loaded, and a page that was moved past never shows.
- A click on a link to the page still on screen, while another page loads, keeps that page but doesn't scroll it to the top or focus its title. That was so before too.
- A new version of preact-iso is checked for `LocationProvider.ctx` and `lazy`'s `preload` before it is taken, along with what 0153 lists. The tests in `apps/e2e/tests/loading.spec.ts` fail if either stops working.
