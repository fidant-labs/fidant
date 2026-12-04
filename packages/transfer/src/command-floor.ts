/**
 * The `fidant` command's version floor, which the pages publish at `/command.json`
 * (docs/decisions/0055-installed-command-version-skew.md). A pull request that breaks
 * a form a released command uses bumps `version` in apps/cli/package.json and raises
 * this to it.
 */
export const MINIMUM_COMMAND = "0.3.0";

/** What `/command.json` holds: the lowest command the pages support, and the newest. */
export interface CommandFile {
  minimum: string;
  current: string;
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

/** The text of `/command.json` for a build whose command is `current`. Throws on a bad version or a floor above it. */
export function commandFile(current: string, minimum: string = MINIMUM_COMMAND): string {
  if (!isVersion(current) || !isVersion(minimum)) {
    throw new Error("command.json needs X.Y.Z versions");
  }
  if (compareVersions(minimum, current) > 0) {
    throw new Error("command.json's minimum is above its current version");
  }
  const file: CommandFile = { minimum, current };
  return `${JSON.stringify(file)}\n`;
}

/**
 * Reads `/command.json`'s text, or gives undefined when it isn't a plain object whose
 * `minimum` and `current` pass isVersion. Never throws.
 *
 * Extra fields are ignored on purpose: a strict parser would make every released
 * command fail open forever once a later release adds a field to the file.
 */
export function parseCommandFile(text: string): CommandFile | undefined {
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
  return { minimum, current };
}
