// The browser's "Leave site?" prompt, while closing or reloading the tab would lose something.

import { useLayoutEffect } from "preact/hooks";

/** Asks before the tab closes or reloads, while active. */
export function useLeaveWarning(active: boolean): void {
  // With the commit, not after paint: a hidden tab may paint late, and closes unasked meanwhile.
  useLayoutEffect(() => {
    if (!active) {
      return;
    }
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [active]);
}
