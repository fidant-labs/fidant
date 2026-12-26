// Reads the CLI's version floor that the origin's pages publish at /cli.json
// (docs/decisions/0055-installed-command-version-skew.md), in place of the old HEAD reach check.
// The request is one GET of that path and carries nothing else: no query, no body, no cookies
// and nothing of the file, its name or a key.
//
// Only a fetch that throws (no answer at all) stops sending. Every other outcome fails open: a
// redirect, any status but 200, a body over the cap or that can't be read, text that isn't UTF-8
// JSON of the right shape, or a version that fails the check. Other origins, the local stack and
// an older build may serve no floor. So the floor is no kill switch for a release with a security
// hole: an origin, a proxy or a network that drops the file lets every CLI go on.
//
// The same file names the relays the pages know, STUN too. The CLI then takes no other from the
// signaling server (0167, 0185), and any when the file has no list.
//
// Nothing from the body or from an error reaches the output, since text from the network can
// carry terminal escapes. Only fixed texts, the CLI's own version, the origin and versions
// that pass isVersion (digits and dots) are printed.

import { compareVersions, isVersion, parseCliFile } from "@fidant/transfer/cli-floor";
import { installKind, upgradeHow } from "./install.ts";
import { errorCode, reachProblem } from "./reach.ts";
import { readCapped } from "./signaling.ts";

const CLI_PATH = "/cli.json";
/** As /signals.json's cap: far above the real file. */
const MAX_CLI_BYTES = 64 * 1024;
const TIMEOUT_MS = 10_000;

export type Floor =
  /** The origin gave no answer at all; `problem` is reachProblem's text. */
  | { kind: "unreachable"; problem: string }
  /** This CLI is older than the floor `minimum`. */
  | { kind: "below"; minimum: string }
  /** Supported, but older than the newest CLI, `current`. */
  | { kind: "behind"; current: string; relays?: string[] }
  /** Up to date, newer, or no usable floor (fails open). */
  | { kind: "ok"; relays?: string[] };

const OK: Floor = { kind: "ok" };

/** Reads the origin's floor for a CLI of `version`. Never throws. */
export async function checkFloor(
  origin: string,
  version: string,
  fetcher: typeof fetch = fetch,
): Promise<Floor> {
  let response: Response;
  try {
    response = await fetcher(`${origin}${CLI_PATH}`, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    return { kind: "unreachable", problem: reachProblem(origin, errorCode(error)) };
  }
  try {
    if (response.type === "opaqueredirect" || response.status !== 200) {
      await response.body?.cancel();
      return OK;
    }
    const bytes = await readCapped(response, MAX_CLI_BYTES);
    if (bytes === undefined) {
      return OK;
    }
    const file = parseCliFile(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!file || !isVersion(version)) {
      return OK;
    }
    if (compareVersions(version, file.minimum) < 0) {
      return { kind: "below", minimum: file.minimum };
    }
    const known = file.relays && { relays: file.relays };
    if (compareVersions(version, file.current) < 0) {
      return { kind: "behind", current: file.current, ...known };
    }
    return { kind: "ok", ...known };
  } catch {
    // A body that fails or times out while read, or isn't UTF-8.
    return OK;
  }
}

/** Why a CLI below the floor stops, without the "fidant: " prefix. */
export function belowText(
  version: string,
  origin: string,
  minimum: string,
  how: string = upgradeHow(installKind()),
): string {
  return `this is fidant ${version}, and ${origin} needs ${minimum} or later. To keep using it, ${how}.`;
}

/** The notice for a CLI behind the newest, without the "fidant: " prefix. */
export function behindText(
  version: string,
  current: string,
  how: string = upgradeHow(installKind()),
): string {
  return `a newer fidant is available: ${current} (this is ${version}). To get it, ${how}.`;
}
