// The button that answers a link's relay ask (decision 0036), on the send and submit pages' cards.

import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button } from "#components/ui/button";

export function AllowButton({
  onAllow,
  focusNext,
  children,
}: {
  onAllow(): void;
  /** What takes focus when the ask ends, however it ends, while this button has it. */
  focusNext(): HTMLElement | null;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  // The cleanup runs before the button leaves the page, so it still knows whether it had focus.
  useLayoutEffect(
    () => () => {
      if (ref.current && ref.current === document.activeElement) {
        focusNext()?.focus({ preventScroll: true });
      }
    },
    [],
  );
  return (
    <Button
      ref={ref}
      type="button"
      onClick={(event: MouseEvent) => {
        // Safari doesn't focus a button that is clicked.
        (event.currentTarget as HTMLElement).focus();
        onAllow();
      }}
    >
      {children}
    </Button>
  );
}
