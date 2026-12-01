export const RELAY_MAX_BYTES = 10_000_000_000;
export const RELAY_CONTACT = "limit@relay.fidant.se";

export type LiftReason = "size" | "share";

export function relayFits(size: number, exempt: boolean): boolean {
  return exempt || size <= RELAY_MAX_BYTES;
}

export function liftMailto(
  address: string | undefined,
  reason: LiftReason,
  copy: { subject: string; body: (address: string | undefined, reason: LiftReason) => string },
): string {
  return `mailto:${RELAY_CONTACT}?subject=${encodeURIComponent(copy.subject)}&body=${encodeURIComponent(copy.body(address, reason))}`;
}
