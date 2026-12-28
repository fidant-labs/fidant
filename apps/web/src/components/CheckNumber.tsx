import { useEffect, useState } from "preact/hooks";
import { useI18n } from "../i18n/I18n.tsx";

// How long a check shows before its answer buttons work: a click or tap already on its way to the
// previous check's button must not answer this one.
const ARM_MS = 500;

/**
 * How long a new connection has to continue an answer that the requester's page took, before either
 * page shows what a new answer needs: its number, or that none shows any more (decision 0228).
 */
export const TAKE_MS = 2000;

/**
 * Whether the answer buttons work for `showing`, what they answer: ARM_MS after it was shown. Another
 * value starts the delay again. Naming it keeps the buttons dead in the render that swaps it in.
 */
export function useArmed(showing: string | undefined): boolean {
  const [armedFor, setArmedFor] = useState<string | undefined>(undefined);
  useEffect(() => {
    const timer = setTimeout(setArmedFor, ARM_MS, showing);
    return () => {
      clearTimeout(timer);
      setArmedFor(undefined);
    };
  }, [showing]);
  return showing !== undefined && armedFor === showing;
}

/** A safety number shown as "482 913", read out digit by digit. */
function Digits({ number }: { number: string }) {
  return (
    <>
      <span
        class="font-mono text-3xl font-semibold tracking-widest tabular-nums"
        aria-hidden="true"
      >
        {number}
      </span>
      <span class="sr-only">{[...number.replace(" ", "")].join(" ")}</span>
    </>
  );
}

/** A safety number, heard when it appears. */
export function CheckNumber({ number }: { number: string | undefined }) {
  return (
    <p class="m-0" role="status">
      {number && <Digits number={number} />}
    </p>
  );
}

/**
 * A request connection's safety number to read out or compare, with `hint` under it (decisions 0120
 * and 0127). Nothing while there is no number, and `withheld` when it is null. `heard`: what a
 * screen reader says before it, on a page with several.
 */
export function SafetyNumber({
  number,
  hint,
  withheld,
  heard,
}: {
  number: string | null | undefined;
  hint: string | undefined;
  withheld: string;
  heard?: string;
}) {
  const { t } = useI18n();
  return (
    <div class={number !== undefined ? "mt-2 text-[0.85rem] text-muted-foreground" : undefined}>
      {/* Always there, so the number is heard with its label when it arrives. */}
      <div role="status">
        {number === null && <p class="m-0">{withheld}</p>}
        {number && (
          <>
            <p class="m-0">
              {heard && <span class="sr-only">{heard}</span>}
              <span aria-hidden={heard ? "true" : undefined}>{t.submit.number}</span>
            </p>
            <p class="m-0 text-foreground">
              <Digits number={number} />
            </p>
          </>
        )}
      </div>
      {number && hint && <p class="mt-0.5 mb-0">{hint}</p>}
    </div>
  );
}
