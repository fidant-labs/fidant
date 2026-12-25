// The card for one thing a page lists or asks for: a file, the secret, a request form's field, a
// link. Every such card has its title row at the top and its buttons, Remove last, at the upper
// right, level with the title, so the × sits in the same place on every page (FID-945).

import type { ComponentChildren } from "preact";
import { Card, CardContent } from "#components/ui/card";
import type { Props } from "./props.ts";

export function ItemCard({
  icon,
  title,
  aside,
  asideOver = false,
  actions,
  class: className,
  children,
  ...props
}: Omit<Props<"div">, "title" | "icon" | "className"> & {
  /** Before the title, at its line's height. */
  icon?: ComponentChildren;
  /** The card's first line: a name, a label, or a link's steps. */
  title: ComponentChildren;
  /** A small button at the end of the title's line, under a title that leaves it no room. */
  aside?: ComponentChildren;
  /** Under the title, `aside` lies over the end of the row there, so it adds no height. That row
      must be one line whose end may be covered. */
  asideOver?: boolean;
  /** The buttons at the upper right, Remove last. They come last in the markup, so the keyboard
      reaches them after the card's fields and buttons. */
  actions?: ComponentChildren;
  /** Under the title row: a flex column, whose last row can push itself down with mt-auto. */
  children?: ComponentChildren;
}) {
  return (
    <Card {...props} className={className}>
      <CardContent className="grid flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_1fr] gap-x-2">
        <div class="col-start-1 row-start-1 flex min-w-0 flex-wrap gap-x-2">
          <div class="flex min-h-6 max-w-full min-w-0 flex-auto items-center gap-2 text-[1.05rem] font-semibold wrap-anywhere">
            {icon}
            {title}
          </div>
          {aside && (
            <div class={`relative ms-auto ${asideOver ? "h-0" : "h-6"}`}>
              {/* The shadow covers that row's end under the buttons too. */}
              <div class="flex bg-card ps-1 shadow-[2.5rem_0_0_var(--card)]">{aside}</div>
            </div>
          )}
        </div>
        <div class="col-span-2 row-start-2 flex min-w-0 flex-col">{children}</div>
        {/* -my-1 centres the 2rem buttons on the title's line, which is at least as tall as they
            leave, so the card keeps its height when they go; -mr-2 sets the last button's box
            half the card's padding in from its edge. */}
        {actions && (
          <div class="relative col-start-2 row-start-1 -my-1 -mr-2 flex items-start gap-1">
            {actions}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
