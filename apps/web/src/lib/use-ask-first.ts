// A button that asks before it does what can't be undone: the first press asks, the second does it.

import type { TargetedMouseEvent } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

/** Asks only while `needed`. A press on anything else, or the keyboard moving on, takes the question back. */
export function useAskFirst(needed: boolean, act: () => void) {
  const [asked, setAsked] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const asking = asked && needed;
  useEffect(() => {
    if (!needed) {
      setAsked(false);
    }
  }, [needed]);
  // With the commit, not after paint, so a quick press isn't missed.
  useLayoutEffect(() => {
    // Not the document, which may get no click for a tap on plain text in Safari on iPhone.
    const app = document.getElementById("app");
    const own = button.current;
    if (!asking || !app || !own) {
      return;
    }
    // Not on blur or pointerdown: the question goes, and what is being pressed would move away.
    const onClick = (event: Event) => {
      if (!event.composedPath().includes(own)) {
        setAsked(false);
      }
    };
    const onKeyUp = () => {
      if (document.activeElement !== own) {
        setAsked(false);
      }
    };
    app.addEventListener("click", onClick);
    app.addEventListener("keyup", onKeyUp);
    return () => {
      app.removeEventListener("click", onClick);
      app.removeEventListener("keyup", onKeyUp);
    };
  }, [asking]);
  const onClick = (event: TargetedMouseEvent<HTMLButtonElement>) => {
    if (needed && !asking) {
      setAsked(true);
    } else if (!asking || event.detail < 2) {
      // A double click is one press.
      act();
    }
  };
  return { asking, button, onClick };
}
