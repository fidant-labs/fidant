import { useEffect, useState } from "preact/hooks";

// How long a question shows before its answer buttons work: a click or tap already on its way to the
// previous one's button must not answer this one.
const ARM_MS = 500;

/**
 * Whether the answer buttons work for `showing`, what they answer: ARM_MS after it was shown. Another
 * value starts the delay again. Naming it keeps the buttons dead in the render that swaps it in.
 */
export function useArmed(showing: string | object | undefined): boolean {
  const [armedFor, setArmedFor] = useState<string | object | undefined>(undefined);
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
