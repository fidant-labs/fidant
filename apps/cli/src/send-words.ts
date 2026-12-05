// Words both senders of the command print: the menu (menu-view.ts) and `fidant <file>` without
// it (send-command.ts). A leaf module, so neither imports the other's view.

export function formatBytes(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return unit === 0 ? `${bytes} B` : `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/**
 * The command's words for a frame version mismatch. `upgrade` is install.ts's upgradeHow for
 * how this copy was installed.
 */
export function senderOutdatedWords(upgrade: string): string {
  return `this command is older than the recipient's page; ${upgrade}`;
}
export const RECIPIENT_OUTDATED_WORDS = "the recipient's page is older; they should reload it";
