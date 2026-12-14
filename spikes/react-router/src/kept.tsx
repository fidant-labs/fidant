// A stand-in for a transfer page held in memory: it ticks while mounted, so a reading that keeps
// growing across navigations shows the page stayed mounted. Shared by the router variants.

import { useEffect, useState } from "preact/hooks";

export function KeptPage() {
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTicks((n) => n + 1), 100);
    return () => clearInterval(timer);
  }, []);
  return (
    <section>
      <h1>Fake transfer</h1>
      <p>
        Ticks: <output id="kept-ticks">{ticks}</output>
      </p>
    </section>
  );
}
