import { useEffect, useState } from "preact/hooks";

/** Whether the browser says that this device has no network. Only `false` says something: a browser on a network that leads nowhere is `onLine` too. */
export const isOffline = (browser: { readonly onLine?: unknown } = navigator): boolean =>
  browser.onLine === false;

/** `isOffline` now, and how many times it has changed since the component mounted. */
export function useNetwork(): { offline: boolean; changes: number } {
  const [network, setNetwork] = useState(() => ({ offline: isOffline(), changes: 0 }));
  useEffect(() => {
    const update = () =>
      setNetwork((before) =>
        before.offline === isOffline()
          ? before
          : { offline: !before.offline, changes: before.changes + 1 },
      );
    update();
    addEventListener("online", update);
    addEventListener("offline", update);
    return () => {
      removeEventListener("online", update);
      removeEventListener("offline", update);
    };
  }, []);
  return network;
}
