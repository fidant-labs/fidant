// Turns --wait minutes into a timer delay. setTimeout runs a delay above 2^31-1 ms
// after 1 ms, so such a value is refused instead of ending the command at once. A
// wait under a second would end the command before anyone could use the link, so
// that is refused too.

const MIN_WAIT_MS = 1_000;
const MAX_TIMER_MS = 2_147_483_647;

/** Milliseconds for minutes from 1 second to what the timer can hold, else undefined. */
export function waitMilliseconds(minutes: string): number | undefined {
  const ms = Number(minutes) * 60_000;
  return Number.isFinite(ms) && ms >= MIN_WAIT_MS && ms <= MAX_TIMER_MS ? ms : undefined;
}
