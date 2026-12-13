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
