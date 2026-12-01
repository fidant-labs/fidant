import { MAX_PADDABLE_SIZE, paddedLength } from "./frames.ts";

export const RELAY_MAX_BYTES = 10_000_000_000;
const RELAY_CONTACT = "limit@relay.fidant.se";

export function relayFits(size: number, exempt: boolean): boolean {
  return (
    exempt || (size <= MAX_PADDABLE_SIZE && paddedLength(size) <= paddedLength(RELAY_MAX_BYTES))
  );
}

export function relayTickable(secret: boolean, size: number | undefined, exempt: boolean): boolean {
  return secret || (size !== undefined && relayFits(size, exempt));
}

export function liftMailto(
  address: string | undefined,
  copy: { subject: string; body: (address: string | undefined) => string },
): string {
  return `mailto:${RELAY_CONTACT}?subject=${encodeURIComponent(copy.subject)}&body=${encodeURIComponent(copy.body(address).replace(/\n/g, "\r\n"))}`;
}
