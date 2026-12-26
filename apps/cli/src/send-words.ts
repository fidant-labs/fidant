// Words both senders of the CLI print: the menu (menu-view.ts) and `fidant <file>` without
// it (send-command.ts), and some that `fidant request` prints too. A leaf module, so neither imports the other's view.

import { serverWatch } from "@fidant/transfer/server-watch";

const units = ["B", "kB", "MB", "GB", "TB"];
const SIZE = new RegExp(`^(\\d+(?:\\.\\d+)?) ?(${units.join("|")})$`, "i");

export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return unit === 0 ? `${bytes} B` : `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/**
 * The bytes of a size written as formatBytes prints it, like 500MB or 1.5 GB, in any case, rounded
 * to a whole byte (0136 point 1). Undefined for anything else, for less than 1 byte and for more
 * than a safe integer.
 */
export function parseSize(text: string): number | undefined {
  const [, number, unit = ""] = SIZE.exec(text) ?? [];
  const power = units.findIndex((name) => name.toLowerCase() === unit.toLowerCase());
  const bytes = Number(number) * 1000 ** power;
  return bytes >= 1 && Number.isSafeInteger(Math.round(bytes)) ? Math.round(bytes) : undefined;
}

/** What the CLI calls each of `count` secrets, in order: numbered when there are several. */
export const secretNames = (count: number): string[] =>
  count === 1 ? ["Secret"] : Array.from({ length: count }, (_, i) => `Secret ${i + 1}`);

/**
 * Says that the server can't be reached, and that it is back once no `source` is without it: once
 * per outage, not once per reconnect attempt.
 */
export function serverLines(log: (line: string) => void) {
  let said = false;
  /** The sources that have the server. */
  const open = new Set<unknown>();
  const say = () => {
    if (!said) {
      said = true;
      log("Lost the server. Reconnecting…");
    }
  };
  const watch = serverWatch((gone) => {
    if (gone) {
      say();
    } else if (said && open.size > 0) {
      said = false;
      log("Reconnected to the server.");
    }
  });
  return {
    /** Says it at once. */
    lost(source?: unknown) {
      open.delete(source);
      say();
      watch.lost(source);
    },
    /** `source` has no server yet: says it unless `back` or `done` comes within the page's 10 s. */
    waiting(source?: unknown) {
      open.delete(source);
      watch.lost(source);
    },
    back(source?: unknown) {
      open.add(source);
      watch.clear(source);
    },
    /** `source` needs the server no more, which may still be gone. */
    done(source?: unknown) {
      open.delete(source);
      watch.clear(source);
    },
  };
}

/**
 * The CLI's words for a frame version mismatch. `upgrade` is install.ts's upgradeHow for
 * how this copy was installed.
 */
export function senderOutdatedWords(upgrade: string): string {
  return `this CLI is older than the recipient's page; ${upgrade}`;
}
export const RECIPIENT_OUTDATED_WORDS = "the recipient's page is older; they should reload it";
