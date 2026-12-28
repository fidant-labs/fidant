/**
 * The CLI's version floor, which the pages publish at `/cli.json`
 * (docs/decisions/0055-installed-command-version-skew.md). A pull request that breaks
 * a form a released CLI uses bumps `version` in apps/cli/package.json and raises
 * this to it.
 *
 * Those forms, each with its file. Shared with the server, in packages/protocol/src:
 * - signaling.ts: the signaling messages, their limits and close code, and the rules for
 *   link IDs, link secrets, an emailed link's fragment and names
 *
 * Shared with the pages:
 * - packages/protocol/src/handoff.ts: the `fidant browser` handoff
 * - cli-floor.ts: `/cli.json`
 * - signaling-list.ts: `/signals.json`
 * - apps/web/signals.json: its first address, which the CLI bundles as fidant.se's fallback
 *
 * Shared with the other end of a transfer, in this folder:
 * - base64url.ts: the encoding of link IDs, secrets, keys and sealed signals
 * - link.ts: the recipient link
 * - request.ts: the request link, the sender's key message, the key exchange, the fingerprint
 * - keys.ts: the signal and file keys, and how a signal is sealed
 * - peer-signal.ts: what a sealed signal holds, the version marker, the data channel's label
 * - peer.ts: the order of the signals
 * - sender-controller.ts, sender-state.ts, receiver-controller.ts and receive-guards.ts: what each
 *   end does on the other's messages, such as joining again on "turn"
 * - check.ts: the safety number and the fingerprint commit
 * - frames.ts: the frames with FRAME_VERSION, META, the padding, and which file names, types
 *   and sizes are allowed
 * - send-file.ts and receive-file.ts: the order of the frames
 * - form.ts: the FORM body, and how a choice is answered
 * - bundle.ts and bundle-sink.ts: the manifest, the items after it, their limits, and which
 *   bundles a recipient takes
 * - text-secret.ts: how the manifest marks a text, and its limits
 */
export const MINIMUM_CLI = "0.28.0";

/** What `/cli.json` holds: the lowest CLI the pages support, and the newest. */
export interface CliFile {
  minimum: string;
  current: string;
  /** The relays' URLs, stun: too, from a build that knows them: the only ones the CLI takes from a server (0167, 0185). */
  relays?: string[];
}

/** `X.Y.Z` with digits only, no leading zeros, each part at most nine digits. */
const VERSION = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;

export function isVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION.test(value);
}

/** Negative when `a` is older than `b`, zero when equal, positive when newer. Both must pass isVersion. */
export function compareVersions(a: string, b: string): number {
  if (!isVersion(a) || !isVersion(b)) {
    throw new Error("not a version");
  }
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

/** The text of `/cli.json` for a build whose CLI is `current`. Throws on a bad version or a floor above it. */
export function cliFile(current: string, minimum: string = MINIMUM_CLI, relays?: string[]): string {
  if (!isVersion(current) || !isVersion(minimum)) {
    throw new Error("cli.json needs X.Y.Z versions");
  }
  if (compareVersions(minimum, current) > 0) {
    throw new Error("cli.json's minimum is above its current version");
  }
  const file: CliFile = { minimum, current, ...(relays && { relays }) };
  return `${JSON.stringify(file)}\n`;
}

/**
 * Reads `/cli.json`'s text, or gives undefined when it isn't a plain object whose
 * `minimum` and `current` pass isVersion. Never throws.
 *
 * Extra fields are ignored on purpose: a strict parser would make every released
 * CLI fail open forever once a later release adds a field to the file.
 */
export function parseCliFile(text: string): CliFile | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const minimum: unknown = Object.hasOwn(value, "minimum")
    ? Reflect.get(value, "minimum")
    : undefined;
  const current: unknown = Object.hasOwn(value, "current")
    ? Reflect.get(value, "current")
    : undefined;
  if (!isVersion(minimum) || !isVersion(current)) {
    return undefined;
  }
  const relays: unknown = Object.hasOwn(value, "relays") ? Reflect.get(value, "relays") : undefined;
  if (!Array.isArray(relays) || !relays.every((url) => typeof url === "string")) {
    return { minimum, current };
  }
  return { minimum, current, relays };
}
