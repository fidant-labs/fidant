import { useEffect, useState } from "preact/hooks";
import { useI18n } from "../i18n/I18n.tsx";

// How long a check shows before its answer buttons work: a click or tap already on its way to the
// previous check's button must not answer this one.
const ARM_MS = 500;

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

/** A safety number shown as "482 913", heard digit by digit when it appears. */
export function CheckNumber({ number }: { number: string | undefined }) {
  return (
    <p class="m-0" role="status">
      {number && (
        <>
          <span
            class="font-mono text-3xl font-semibold tracking-widest tabular-nums"
            aria-hidden="true"
          >
            {number}
          </span>
          <span class="sr-only">{[...number.replace(" ", "")].join(" ")}</span>
        </>
      )}
    </p>
  );
}

/**
 * A request connection's safety number to read out or compare, with `hint` under it (decisions 0120
 * and 0127). Nothing while there is no number.
 */
export function SafetyNumber({ number, hint }: { number: string | undefined; hint: string }) {
  const { t } = useI18n();
  return (
    <div class={number ? "mt-2 text-[0.85rem] text-muted-foreground" : undefined}>
      {number && <p class="m-0">{t.submit.number}</p>}
      {/* Always there, so the number is heard when it arrives. */}
      <div class="text-foreground">
        <CheckNumber number={number} />
      </div>
      {number && <p class="mt-0.5 mb-0">{hint}</p>}
    </div>
  );
}
