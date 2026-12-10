// One check and one wording for a file the CLI refuses by its name or size, in both modes:
// `fidant <file>` and `fidant browser <file>`. The words are the send page's (site-transfer-en.ts,
// send.fileError), so a refused file reads the same in the terminal as on the page;
// file-problem.test.ts checks they stay equal.

import { fileProblem } from "@fidant/transfer/frames";

export const REFUSALS = {
  unsafe:
    "This file name contains characters that can't be sent, or three or more spaces in a row. Rename the file and try again.",
  tooLong: "This file name is too long to send. Rename the file and try again.",
  tooBig: "This file is too big to send. Fidant sends files up to 4 PiB.",
} as const;

/**
 * Why the send page would refuse this file, in its own words, or "" when it would take it.
 * `fidant <file>` passes the type it sends (fileType); fidant browser passes "", the type the
 * page gives a handed file.
 */
export function fileRefusal(file: { name: string; type: string; size: number }): string {
  const problem = fileProblem(file);
  return problem ? REFUSALS[problem] : "";
}
