# 0155: Pages built from shared patterns

- Status: Proposed
- Date: 2026-12-15
- Linear: FID-945
- Features: pages

## Context

The send, request, submit and receive pages look slightly different from one another, though they do the same kinds of things. The primitives in `apps/web/src/components/ui/` (`Button`, `Card`, `Input`, from shadcn/ui) are shared, and so are a few pieces built on them, such as `PageBar`, `RemoveButton`, `FileDrop` and `LinkSteps`, but nothing says which pieces a page builds itself. Each page builds its own cards and button rows from the primitives and restyles them with Tailwind classes, so the same thing comes out a little different on each page.

When FID-944 began, the Remove × sat in four places: centred on the send page's file card, beside the secret's label outside any card, in a header row of a request form field, and in the corner of a link card. Continue was a large button on the request page and a default one on the send page. 8 cards used `Card`, with its radius and thin ring, and 14 were built by hand with a larger radius and a thick border.

## Options considered

1. **Fix each difference where it shows.** Each fix is small, but nothing keeps the pages together: the next page or the next change copies whichever version it starts from. FID-941 moved the × to the upper right this way, on four cards, with four sets of offsets.
2. **A design token file and a style guide.** It names the values but doesn't stop a page from combining them its own way, which is where the differences come from.
3. **Patterns: components built from the primitives, which the pages use instead of the primitives.** A pattern owns the layout of one kind of thing on a page: a card for an item with its title and buttons, a step's buttons, a step's header, the bottom bar. A page arranges patterns. A different look is a change to a pattern, or a new variant of a primitive, so every page that uses it gets it.

## Decision

Option 3. The web client has three layers:

1. **Theme values**, in the Tailwind theme (`apps/web/src/styles.css`).
2. **Primitives**, in `apps/web/src/components/ui/`, with a fixed set of variants. Pages don't restyle them with `className`. A primitive's `className` is for the patterns built on it, and for layout (margins, width) on a page.
3. **Patterns**, in `apps/web/src/components/`, built from primitives. The first is `ItemCard` (FID-945): every card for a file, the secret, a request form's field or a link has its title row at the top and its buttons, Remove last, at the upper right, level with the title, and those buttons come last in the markup. FID-944's other sub-issues add `StepActions`, `AddButton` and `Step`, and put `PageBar`, the bottom bar that already exists, on every transfer page. Shared pieces that are already in `apps/web/src/components/`, such as `PageBar` and `RemoveButton`, count as patterns, and a sub-issue extends them rather than adding a second.

A page that needs something no pattern offers extends a pattern rather than copying one.

## Consequences

- The × sits in the same place on every card, and a change to where it sits is one change in `ItemCard`.
- Cards with a Remove now use `Card`'s radius and ring. The file drop boxes and the other hand-made cards keep the larger radius until FID-948 moves them onto one radius.
- On a request form's field and on a request link's card, the keyboard now reaches the field's Move up, Move down and Remove, or the card's Remove, after everything else in the card, as on the other cards, instead of right after the label field or Copy.
- Their text now takes `Card`'s smaller size, as the link cards' did already.
- Pages on `main` still restyle primitives in places, for example the dashed add buttons on the request page, the bottom bar's button on the send page and buttons in the link cards. FID-944's sub-issues remove them as they add the patterns that replace them, and the record stays Proposed until then: FID-949, the last of them, sets it to Accepted.
- FID-949 adds a test that fails when a page restyles a primitive, so the layers hold without anyone having to remember them.
