// A group request's submissions as one CSV file (decision 0224): a row for each, the sender's typed
// name first, then a column per field, a file as its name only.

import type { Submission } from "../receive/ReceivePage.tsx";

// A cell may also start after a separator or a line break inside a text: a spreadsheet that expects
// the other separator splits there, and the quotes no longer hold it together.
// Characters that don't show may stand before the sign. The run stops at a tab or a line break, where
// the next match starts, so a long run is read once.
const FORMULA =
  /(^|[,;\t\n])(?=(?:(?![\t\n])[\s"\p{Cc}\p{Default_Ignorable_Code_Point}])*[=+\-@＝＋－＠])/gu;

/** One quoted cell, with an apostrophe before whatever a spreadsheet would run as a formula. */
function cell(text: string): string {
  const safe = text
    .replace(/\r\n?/g, "\n")
    .replace(FORMULA, "$1'")
    .replace(/^(?=[\t\n])/, "'")
    .replaceAll('"', '""');
  return `"${safe}"`;
}

/**
 * The separator that a spreadsheet on this computer most likely expects: a semicolon where numbers
 * have a decimal comma, as in Swedish.
 */
export function csvSeparator(lang: string, decimal = (1.5).toLocaleString()): "," | ";" {
  return lang === "sv" || decimal.includes(",") ? ";" : ",";
}

/** Starts with a byte order mark, without which Excel misreads letters such as å, ä and ö. */
export function answersCsv(
  submissions: readonly Submission[],
  nameHeading: string,
  separator: "," | ";",
): string {
  const labels = submissions[0]?.items.map(({ label }) => label) ?? [];
  const rows = submissions.map(({ from, items }) => [
    from,
    ...items.map((item) => ("blob" in item ? item.name : item.text)),
  ]);
  return `\ufeff${[[nameHeading, ...labels], ...rows]
    .map((row) => `${row.map(cell).join(separator)}\r\n`)
    .join("")}`;
}
