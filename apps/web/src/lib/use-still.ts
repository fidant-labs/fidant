import { useEffect, useState } from "preact/hooks";
import { STILL_MS } from "./format.ts";

/**
 * Whether a download has stood at `bytes` for STILL_MS, between its first byte and its last, and
 * whether it has moved on from such a standstill before.
 */
export function useStill(bytes: number, size: number): { still: boolean; again: boolean } {
  const [stood, setStood] = useState<{ first: number; last: number }>();
  const partway = bytes > 0 && bytes < size;
  useEffect(() => {
    if (!partway) {
      return;
    }
    const timer = setTimeout(
      () => setStood((before) => ({ first: before?.first ?? bytes, last: bytes })),
      STILL_MS,
    );
    return () => clearTimeout(timer);
  }, [bytes, partway]);
  return { still: stood?.last === bytes, again: stood !== undefined && stood.first !== bytes };
}
