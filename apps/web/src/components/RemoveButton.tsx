// Remove as an ×, on the send, request and submit pages' cards, files, secret and form fields, and
// what happens to focus and held keys around it.

import type { ComponentProps } from "preact";
import { Icon } from "#components/icons";
import { Button } from "#components/ui/button";

/** An × button; its `aria-label` names what it removes. */
export function RemoveButton(props: Omit<ComponentProps<typeof Button>, "children">) {
  return (
    <Button type="button" variant="ghost" size="icon" {...props}>
      <Icon name="x" />
    </Button>
  );
}

/** A held key's repeats do nothing: focus moves on after a press, and the repeats would press what took it. */
export function dropRepeat(event: KeyboardEvent) {
  if (event.repeat) {
    event.preventDefault();
  }
}

/**
 * The removed card held focus: after the re-render it goes to the Remove (`data-remove`) of the
 * card after it in `keys`, else the one before, else the element `fallback` names.
 */
export function focusAfterRemove(
  keys: readonly (string | number)[],
  removed: string | number,
  fallback: string,
) {
  const index = keys.indexOf(removed);
  const neighbour = keys[index + 1] ?? keys[index - 1];
  requestAnimationFrame(() => {
    const button =
      neighbour === undefined
        ? null
        : document.querySelector<HTMLElement>(`[data-remove="${neighbour}"]`);
    (button ?? document.getElementById(fallback))?.focus();
  });
}
