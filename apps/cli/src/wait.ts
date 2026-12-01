// Turns --wait minutes into a timer delay. setTimeout runs a delay above 2^31-1 ms
// after 1 ms, so such a value is refused instead of ending the command at once.

const MAX_TIMER_MS = 2_147_483_647;

/** Milliseconds for a positive number of minutes the timer can hold, else undefined. */
export function waitMilliseconds(minutes: string): number | undefined {
  const ms = Number(minutes) * 60_000;
  return Number.isFinite(ms) && ms > 0 && ms <= MAX_TIMER_MS ? ms : undefined;
}
