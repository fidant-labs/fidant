// The button that answers a link's relay ask (decision 0036), on the send and submit pages' cards.

import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { Button } from "#components/ui/button";

export function AllowButton({
  onAllow,
  passFocus,
  children,
}: {
  onAllow(): void;
  /** Moves focus on when the ask ends, however it ends, while this button has it. */
  passFocus(): void;
  children: ComponentChildren;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  // The cleanup runs before the button leaves the page, so it still knows whether it had focus.
  useLayoutEffect(
    () => () => {
      if (ref.current && ref.current === document.activeElement) {
        passFocus();
      }
    },
    [],
  );
  return (
    <Button
      ref={ref}
      type="button"
      onClick={() => {
        // Safari doesn't focus a button that is clicked.
        ref.current?.focus();
        onAllow();
      }}
    >
      {children}
    </Button>
  );
}
