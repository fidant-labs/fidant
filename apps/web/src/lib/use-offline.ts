import { useEffect, useState } from "preact/hooks";

// Only `false` says something: a browser on a network that leads nowhere is `onLine` too.
const isOffline = () => navigator.onLine === false;

/** Whether the browser says that this device has no network. */
export function useOffline(): boolean {
  const [offline, setOffline] = useState(isOffline);
  useEffect(() => {
    const update = () => setOffline(isOffline());
    update();
    addEventListener("online", update);
    addEventListener("offline", update);
    return () => {
      removeEventListener("online", update);
      removeEventListener("offline", update);
    };
  }, []);
  return offline;
}
