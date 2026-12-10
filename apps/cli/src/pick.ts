// The words and the parsing for the answer to a choice field of a request's form
// (docs/decisions/0130-cli-answer-choice-fields.md): the question on the terminal, the numbers
// typed at it, and a --pick value. Pure: send-command.ts draws, sender.ts sends.
//
// pickList holds the requester's own words, which only a stderr that is a terminal may show
// (0107 point 13, 0115 point 10). No problem here names a label, an option or what was given,
// so one may go to any stderr.

import { type Field, isChoiceAnswer } from "@fidant/transfer/form";
import { printable } from "./printable.ts";

export type ChoiceField = Field & { kind: "choice" };

/** A choice field's answer, which isChoiceAnswer takes, or why there is none. */
export type Picked = { text: string } | { problem: string };

/** The question above the prompt: the field's label and its numbered options, a line each. */
export function pickList({ label, options }: ChoiceField): string {
  const width = String(options.length).length;
  const lines = options.map((o, i) => `  ${String(i + 1).padStart(width)}. ${printable(o)}\n`);
  return `${printable(label)}\n${lines.join("")}`;
}

/** The prompt line under pickList. */
export function pickPrompt({ multi, options: { length } }: ChoiceField): string {
  if (length === 1) {
    return "Number (1): ";
  }
  return multi
    ? `Numbers (1-${length}), like 1 ${Math.min(3, length)}: `
    : `Number (1-${length}): `;
}

/** The picks in the field's order, one per line. Each must be one of its options. */
const inOrder = ({ options }: ChoiceField, picks: readonly string[]) =>
  picks.toSorted((a, b) => options.indexOf(a) - options.indexOf(b)).join("\n");

/** The answer in the numbers typed at pickPrompt: digits, separated by spaces and commas. */
export function typedAnswer(field: ChoiceField, typed: string): Picked {
  const { multi, options } = field;
  const type =
    options.length === 1 ? "Type the number 1." : `Type a number from 1 to ${options.length}.`;
  const numbers = typed.split(/[ ,]+/).filter((n) => n !== "");
  if (numbers.length === 0) {
    return { problem: `Nothing is picked. ${type}` };
  }
  if (!multi && numbers.length > 1) {
    return { problem: `Only one can be picked here. ${type}` };
  }
  const picks = numbers.map((n) => options[Number(n) - 1]).filter((o) => o !== undefined);
  if (picks.length < numbers.length) {
    return { problem: `That isn't on the list. ${type}` };
  }
  const text = inOrder(field, picks);
  // Only a repeated number is left to refuse.
  return isChoiceAnswer(field, text)
    ? { text }
    : { problem: "The same number is there twice. Type each number once." };
}

/**
 * The answer in a --pick value: the exact text of an option, or of several, one per line in any
 * order. A problem goes on from the words that say which --pick it is, like "The first --pick".
 */
export function givenAnswer(field: ChoiceField, value: string): Picked {
  const picks = value.split("\n");
  if (picks.includes("")) {
    return { problem: "is empty or has an empty line" };
  }
  if (!field.multi && picks.length > 1) {
    return { problem: "has several lines, but only one option can be picked there" };
  }
  if (!picks.every((pick) => field.options.includes(pick))) {
    return { problem: "isn't the exact text of an option there" };
  }
  const text = inOrder(field, picks);
  // Only a repeated option is left to refuse.
  return isChoiceAnswer(field, text) ? { text } : { problem: "has the same option twice" };
}
