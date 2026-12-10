// The drawing of how the file travels, on the receive page.

import { ArtComputer, ArtLockedFile, ArtServer } from "./icons.tsx";

export type DirectState = "ready" | "active" | "done";

/**
 * Where the locked file is drawn in each state: on the sender's computer, on its way, or arrived.
 * Each path's own drawing sets --art-from and --art-via; with less motion the file rests halfway.
 */
const FILE_AT: Record<DirectState, string> = {
  ready: "[translate:var(--art-from)]",
  active: "motion-reduce:animate-none motion-reduce:[translate:var(--art-half)]",
  done: "",
};

/**
 * The /how page's drawing of how the file travels: straight from the sender's computer to the
 * recipient's, or, with `via`, up to the named relay and down again. The names are under the
 * computers. Hidden from screen readers, so always pair it with a sentence that says the same.
 */
export function Direct({
  from,
  to,
  state,
  via,
}: {
  from: string;
  to: string;
  state: DirectState;
  /** The relay the file goes through, if it does. */
  via?: string | undefined;
}) {
  // Both drawings put the computers at x 44 and 196 of 240, the file's resting place on the right one.
  const y = via ? 108 : 72;
  return (
    <div class={`mx-auto mb-3 w-full max-w-72`} aria-hidden="true">
      <div class="relative">
        <svg
          class="w-full"
          viewBox={via ? "0 0 240 144" : "0 38 240 68"}
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d={via ? "M94 50 72 72m74-22 22 22" : `M82 ${y - 8}h76`}
            class={`text-muted-foreground ${state === "ready" ? "[stroke-dasharray:3_5]" : ""}`}
          />
          {via && <ArtServer x={120} y={24} />}
          <ArtComputer x={44} y={y} />
          <ArtComputer x={196} y={y} />
          <g
            class={`[--art-from:-152px_0] ${via ? "[--art-half:-76px_-76px] [--art-via:-76px_-76px]" : "[--art-half:-76px_0]"} ${state === "active" ? (via ? "animate-relay-loop" : "animate-travel-loop") : ""} ${FILE_AT[state]}`}
          >
            <ArtLockedFile x={196} y={y - 8} />
          </g>
        </svg>
        {via && (
          // Beside the relay, from just past its icon (148 of 240) to the drawing's edge.
          <span class="absolute top-[17%] left-[64%] max-w-[36%] -translate-y-1/2 text-[0.85rem] leading-tight text-muted-foreground">
            {via}
          </span>
        )}
      </div>
      {/* Under each computer: the columns match the drawing's (88, 64 and 88 of 240). */}
      <div class="grid grid-cols-[88fr_64fr_88fr] text-center text-[0.85rem] text-muted-foreground">
        <span class="truncate">{from}</span>
        <span />
        <span class="truncate">{to}</span>
      </div>
    </div>
  );
}
