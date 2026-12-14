// The browser's "Leave site?" prompt, while closing or reloading the tab would lose something.

import { useEffect } from "preact/hooks";

/** Asks before the tab closes or reloads, while active. */
export function useLeaveWarning(active: boolean): void {
  useEffect(() => {
    if (!active) {
      return;
    }
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [active]);
}
