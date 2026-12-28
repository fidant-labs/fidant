// The submit page's side of the safety number (decisions 0127 and 0228). While the submitter
// compares, the sender controller sends nothing of the answer before their "It matches", which holds
// for the link. Any other answer is about the one number it was given for, so a new connection, which
// has a new number, asks again.

/** What the submitter answered about `number`, other than that it matches. */
export type NumberAnswer = { number: string; said: "later" | "differs" };

/** The part of the page that waits for the safety number, or undefined when nothing does. */
export type Hold = {
  /** The number the dialog asks about now. */
  ask: string | undefined;
  /** "Compare number" opens the dialog again. */
  comparable: boolean;
  /** The submitter said that the numbers differ, and no other number came since. */
  differs: boolean;
};

export function holdOf(page: {
  submitted: boolean;
  /** The toggle is on Safety number. */
  check: boolean;
  /** The submitter said that a number of this link matches. */
  matched: boolean;
  /** The open connection's number, once the form came on it. */
  number: string | undefined;
  answer: NumberAnswer | undefined;
}): Hold | undefined {
  const { number, answer } = page;
  if (!page.submitted || !page.check || page.matched) {
    return undefined;
  }
  const answered = number !== undefined && answer?.number === number;
  return {
    ask: answered ? undefined : number,
    comparable: answered,
    differs: answer?.said === "differs" && (answered || number === undefined),
  };
}
