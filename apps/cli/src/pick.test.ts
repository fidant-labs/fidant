import assert from "node:assert/strict";
import { test } from "node:test";
import { isChoiceAnswer } from "@fidant/transfer/form";
import {
  type ChoiceField,
  givenAnswer,
  type Picked,
  pickList,
  pickPrompt,
  typedAnswer,
} from "./pick.ts";

const choice = (multi: boolean, ...options: string[]): ChoiceField => ({
  kind: "choice",
  label: "Lunch",
  multi,
  options,
});
const one = choice(false, "Soup", "Salad", "Pie");
const several = choice(true, "Mon", "Tue", "Wed");

const problemOf = (picked: Picked) => {
  assert.ok("problem" in picked, JSON.stringify(picked));
  return picked.problem;
};

test("the question lists the numbered options under the label, safe to print", () => {
  assert.equal(pickList(one), "Lunch\n  1. Soup\n  2. Salad\n  3. Pie\n");
  // FORM lets an invisible character such as U+200B through (isLabel); printable shows it.
  const hostile = { ...choice(false, "a​b", "c\x1b[2J"), label: "L⁦x" };
  assert.equal(pickList(hostile), "L?x\n  1. a?b\n  2. c?[2J\n");
  const ten = pickList(choice(true, ..."abcdefghij"));
  assert.ok(ten.includes("\n   9. i\n  10. j\n"), "the numbers line up");
});

test("the prompt gives the range, and an example only where several can be picked", () => {
  assert.equal(pickPrompt(one), "Number (1-3): ");
  assert.equal(pickPrompt(several), "Numbers (1-3), like 1 3: ");
  assert.equal(pickPrompt(choice(true, "a", "b")), "Numbers (1-2), like 1 2: ");
  assert.equal(pickPrompt(choice(true, "a")), "Number (1): ");
  assert.equal(pickPrompt(choice(false, "a")), "Number (1): ");
});

test("typed numbers become the options, in the field's order", () => {
  const cases: [ChoiceField, string, string][] = [
    [one, "2", "Salad"],
    [one, " 3 ,", "Pie"],
    [several, "2", "Tue"],
    [several, "3 1", "Mon\nWed"],
    [several, "3,1, 2", "Mon\nTue\nWed"],
  ];
  for (const [field, typed, text] of cases) {
    assert.deepEqual(typedAnswer(field, typed), { text }, typed);
    assert.ok(isChoiceAnswer(field, text));
  }
});

test("typed numbers that don't fit are explained", () => {
  const range = "Type a number from 1 to 3.";
  const cases: [ChoiceField, string, string][] = [
    [one, "", `Nothing is picked. ${range}`],
    [several, " , ", `Nothing is picked. ${range}`],
    [one, "1 2", `Only one can be picked here. ${range}`],
    [one, "0", `That isn't on the list. ${range}`],
    [one, "4", `That isn't on the list. ${range}`],
    [several, "1 13", `That isn't on the list. ${range}`],
    [several, "9".repeat(200), `That isn't on the list. ${range}`],
    [several, "1 2 1", "The same number is there twice. Type each number once."],
    [choice(false, "a"), "2", "That isn't on the list. Type the number 1."],
  ];
  for (const [field, typed, problem] of cases) {
    assert.deepEqual(typedAnswer(field, typed), { problem }, typed);
  }
});

test("a --pick value is an option's exact text, or several in any order", () => {
  assert.deepEqual(givenAnswer(one, "Salad"), { text: "Salad" });
  assert.deepEqual(givenAnswer(several, "Wed\nMon"), { text: "Mon\nWed" });
  // Options that look like a number or a flag are text like any other.
  const odd = choice(true, "2", "1", "-x", "a, b=c");
  assert.deepEqual(givenAnswer(odd, "a, b=c\n-x\n1"), { text: "1\n-x\na, b=c" });
});

test("a --pick value that doesn't fit gets a reason that names nothing of the form or the value", () => {
  const empty = "is empty or has an empty line";
  const unknown = "isn't the exact text of an option there";
  const cases: [ChoiceField, string, string][] = [
    [one, "", empty],
    [several, "Mon\n", empty],
    [one, "Pizza", unknown],
    [one, "soup", unknown],
    [one, "Soup ", unknown],
    [one, "1", unknown],
    [several, "Mon\r\nTue", unknown],
    [several, "Mon\nSun", unknown],
    [one, "Soup\nPie", "has several lines, but only one option can be picked there"],
    [several, "Mon\nTue\nMon", "has the same option twice"],
  ];
  for (const [field, value, reason] of cases) {
    const problem = problemOf(givenAnswer(field, value));
    assert.equal(problem, reason, JSON.stringify(value));
    for (const word of [field.label, ...field.options, "Pizza", "Sun"]) {
      assert.ok(!problem.toLowerCase().includes(word.toLowerCase()), word);
    }
  }
});
