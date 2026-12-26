# 0155: Pages built from shared patterns

- Status: Accepted
- Date: 2026-12-26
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
2. **Primitives**, in `apps/web/src/components/ui/`, with a fixed set of variants. Pages don't restyle them with `className`. A primitive's `className` is for the patterns built on it, and for layout (where it sits and how much room it takes there) on a page.
3. **Patterns**, in `apps/web/src/components/`, built from primitives. They are:
   - `ItemCard` (FID-945): every card for a file, the secret, a request form's field or a link has its title row at the top and its buttons, Remove last, at the upper right, level with the title, and those buttons come last in the markup.
   - `StepActions` (FID-946): a step's main button and any second ones, 36 px high, with 24 px above them. A button in a card's own row, such as Copy, isn't one of them.
   - `AddButton` (FID-948): the dashed button that adds a field or the secret. `FileDrop`, which takes a file, has the same look.
   - `Step` (FID-948): "Step 1 of 3", the heading and the line under it, on the send, request and submit pages.
   - `PageBar`, the bottom bar. The request page had none of its own when this record was accepted; FID-947 adds it.
   - `Band`: the dark section that ends the landing page and `/apps/slack`.

   Shared pieces that were already in `apps/web/src/components/`, such as `PageBar` and `RemoveButton`, count as patterns, and a change extends them rather than adding a second.

A page that needs something no pattern offers extends a pattern rather than copying one.

## Consequences

- The × sits in the same place on every card, and a change to where it sits is one change in `ItemCard`.
- Every card has one radius, `rounded-xl`, dashed boxes, dialogs and the text pages' cards included. The cards on the transfer pages use `Card`, with its thin ring, except two: the receive page's grey one about how the file travels, which stays without an edge so it doesn't look like more to do, and the submit page's chosen file, which stays in its `FileDrop` box, where a click or a drop changes it. The text pages' cards stay hand-made, because `Card`'s text is smaller than theirs. The pill about a transfer on another page (`App.tsx`) isn't a card and keeps its own radius.
- On a request form's field and on a request link's card, the keyboard now reaches the field's Move up, Move down and Remove, or the card's Remove, after everything else in the card, as on the other cards, instead of right after the label field or Copy.
- Text in a card takes `Card`'s smaller size, as the link cards' did already, so the answers a group request collects have smaller text than before. The receive page's box and the question about a file from the CLI use `Card`'s `lg` size, with the page's 16 px text, because a person decides there whether to trust what is offered.
- `apps/web/src/pages/primitives.test.ts` (FID-949) fails when a page passes a primitive, or a link that looks like a button, a class that isn't layout, so the layers hold without anyone having to remember them. It reads the classes where they are written, so it also refuses classes in a variable, a spread or a `style` on a primitive, and `buttonVariants()` anywhere but in a class attribute. It misses a card, a button or a field that a page builds by hand from plain elements, a primitive under another name, and the classes a page passes to a pattern.
