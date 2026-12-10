// A received file's name made safe to save (0106, "Saving the file"). The name
// comes from the sender's bundle manifest, so it is untrusted. The CLI and the page both
// save under safeName, and try fit(name, " (n)") when that name is taken.

/** The longest file name most file systems take, in UTF-8 bytes. */
export const MAX_NAME_BYTES = 255;

const FALLBACK = "file";
/** A Windows device name, which Windows opens as the device whatever extension, spaces or dots follow it. */
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i;
const encoder = new TextEncoder();

/** The sender's name made into a plain file name: no folders, no hidden file, no device name, at most 255 bytes. */
export function safeName(name: string): string {
  // BundleSink's fileProblem (hasForbiddenCharacters) already refuses control characters; replacing them again costs nothing.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it replaces
  let safe = name.replace(/[/\\<>:"|?*\u0000-\u001f\u007f]/g, "_").replace(/^\./, "_");
  safe = stripTrailing(fit(stripTrailing(safe), ""));
  // After the trim, which can cut "CON", 300 spaces and "x.txt" down to a device name.
  if (DEVICE.test(safe)) {
    safe = stripTrailing(fit(`_${safe}`, ""));
  }
  return /^_*$/.test(safe) ? FALLBACK : safe;
}

/** `name` with `suffix` before its extension, trimmed to MAX_NAME_BYTES without splitting a character. */
export function fit(name: string, suffix: string): string {
  let ext = extname(name);
  if (bytes(ext) + bytes(suffix) >= MAX_NAME_BYTES / 2) {
    ext = ""; // ponytail: an absurd extension is trimmed with the rest
  }
  const room = MAX_NAME_BYTES - bytes(ext) - bytes(suffix);
  let stem = "";
  for (const char of name.slice(0, name.length - ext.length)) {
    if (bytes(stem + char) > room) {
      break;
    }
    stem += char;
  }
  return stem + suffix + ext;
}

/** node:path's extname for a name with no slashes: from the last dot, unless that dot starts the name. */
function extname(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 || name === ".." ? "" : name.slice(dot);
}

function stripTrailing(name: string): string {
  return name.replace(/[. ]+$/, "");
}

function bytes(text: string): number {
  return encoder.encode(text).length;
}
