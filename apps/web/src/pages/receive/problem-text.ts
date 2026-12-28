// The words of a transfer that ended without a file or a secret.

import type { Messages } from "../../i18n/site-en.ts";
import type { ProblemKey } from "./view.ts";

/** `offline`: the body in its place when the recipient's own device was offline, for a problem that can come from that. */
export type ProblemText = { title: string; body: string; detail?: string; offline?: string };

/** `request`: on the Request a file page, whose own page made the link. */
export function problemText(
  t: Pick<Messages, "receive" | "secret">,
  view: { problem: ProblemKey; text?: boolean; bundle?: true },
  request: boolean,
): ProblemText {
  const problems: Record<ProblemKey, ProblemText> = view.text
    ? { ...t.receive.problems, ...t.secret.problems }
    : {
        ...t.receive.problems,
        ...(view.bundle && t.receive.sent.problems),
        ...(request && t.receive.requestProblems),
      };
  return problems[view.problem];
}
