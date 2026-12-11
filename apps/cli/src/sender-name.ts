// The user's own name (--from, the menu's From row), checked as the send page
// checks it before the first recipient: META carries a sender's to every recipient,
// and FORM a requester's to every sender (0145).

import { hasForbiddenCharacters, MAX_FROM_LENGTH, metaFits } from "@fidant/transfer/frames";

/** Why the trimmed name can't be sent at all, in the send page's words; undefined when it can. */
export function nameProblem(from: string): string | undefined {
  if (hasForbiddenCharacters(from)) {
    return "Your name contains characters that can't be sent, or three or more spaces in a row. Remove them and try again.";
  }
  // The page's field stops at MAX_FROM_LENGTH, so it has no wording for this.
  if (from.length > MAX_FROM_LENGTH) {
    return `Your name is too long. Shorten it to ${MAX_FROM_LENGTH} characters or fewer.`;
  }
  return undefined;
}

/** Why the trimmed name can't be sent with this file, in the send page's words; undefined when it can. */
export function fromProblem(
  file: { name: string; type: string; size: number },
  from: string,
): string | undefined {
  const problem = nameProblem(from);
  if (problem) {
    return problem;
  }
  if (!metaFits(file, from)) {
    return "Your name and the file name are too long together. Shorten your name or rename the file.";
  }
  return undefined;
}
