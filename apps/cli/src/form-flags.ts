// The form that fidant request asks with, built from its flags (docs/decisions/0134-cli-request-file-fields.md
// and docs/decisions/0232-cli-request-texts-and-choices.md) or read from a template link
// (docs/decisions/0233-cli-template-link.md). Pure: main.ts reads the flags and says the problem.
// No problem here holds a label or an option, only which flag it is by its position.

import {
  type Field,
  formFits,
  isLabel,
  MAX_FIELDS,
  MAX_LABEL_LENGTH,
  MAX_OPTIONS,
  parseTemplate,
  type Template,
  trimFields,
} from "@fidant/transfer/form";

/** The flags that each add one field to the form, in the order they are given. */
export const FIELD_FLAGS = ["file", "text", "choice", "multi-choice"] as const;
export type FieldFlag = (typeof FIELD_FLAGS)[number];
export const isFieldFlag = (name: string): name is FieldFlag =>
  (FIELD_FLAGS as readonly string[]).includes(name);

const ORDINARY = `use 1 to ${MAX_LABEL_LENGTH} ordinary characters`;

/** A choice field: the label on the value's first line, and an option on each line after it. */
function choiceField(value: string, multi: boolean): Field | string {
  const [label = "", ...options] = value.split("\n").map((line) => line.trim());
  if (options.length === 0) {
    return 'needs its options: write the label on the first line and one option on each line after it, with real line breaks, not \\n, all in one pair of straight quotes (")';
  }
  if (options.length > MAX_OPTIONS) {
    return `has more than ${MAX_OPTIONS} options`;
  }
  const bad = [label, ...options].findIndex((line) => !isLabel(line));
  if (bad !== -1) {
    if (![label, ...options][bad]) {
      return `can't be used: line ${bad + 1} is empty`;
    }
    return `has a line the form can't show, line ${bad + 1}: ${ORDINARY}`;
  }
  if (new Set(options).size < options.length) {
    return "has the same option twice";
  }
  return { kind: "choice", label, multi, options };
}

/** The form's fields in the flags' order, trimmed as the request page trims them, or why there is none. */
export function fieldsFrom(
  flags: readonly { name: FieldFlag; value: string }[],
): { fields: Field[] } | { problem: string } {
  if (flags.length > MAX_FIELDS) {
    return {
      problem: `a request takes at most ${MAX_FIELDS} fields: --file, --text, --choice and --multi-choice together.`,
    };
  }
  const fields: Field[] = [];
  const seen = new Map<FieldFlag, number>();
  for (const { name, value } of flags) {
    const place = (seen.get(name) ?? 0) + 1;
    seen.set(name, place);
    if (name === "choice" || name === "multi-choice") {
      const field = choiceField(value, name === "multi-choice");
      if (typeof field === "string") {
        return { problem: `--${name} ${place} ${field}.` };
      }
      fields.push(field);
      continue;
    }
    const label = value.trim();
    if (!isLabel(label)) {
      return { problem: `--${name} ${place} isn't a label the form can show: ${ORDINARY}.` };
    }
    fields.push({ kind: name, label });
  }
  return { fields };
}

/** Whether `text` is meant as a template link, on any site, whatever its template holds. */
export const looksLikeTemplate = (text: string): boolean =>
  /^\s*https?:\/\/[^/]+\/(?:sv\/be-om|request)\/?#t=/i.test(text);

/**
 * Reads a template link, the address of the request page in English or Swedish with a template after
 * `#t=`, as that page does (0119 point 7). The caller compares `origin` with its own.
 */
export function readTemplateLink(
  text: string,
): { origin: string; template: Template } | { problem: string } {
  const url = URL.parse(text.trim());
  if (!url || !looksLikeTemplate(url.href)) {
    return {
      problem:
        '--template takes a template link, like https://fidant.se/request#t=<JSON>, in one pair of straight quotes (").',
    };
  }
  const template = parseTemplate(url.hash);
  const fields = template && template !== "invalid" ? trimFields(template.fields) : [];
  if (!template || template === "invalid" || !formFits(fields)) {
    return {
      problem:
        "the template link can't be read: it was cut short or changed, or it holds something that a request can't ask for. Put it in one pair of straight quotes (\").",
    };
  }
  return { origin: url.origin, template: { ...template, fields } };
}

/** What a template asks for, a line per field and per option, each under words of ours. */
export const templateLines = (fields: readonly Field[]): string[] =>
  fields.flatMap((field) => [
    `The template asks for: ${field.label} (${field.kind === "choice" ? (field.multi ? "one or more of these" : "one of these") : field.kind})`,
    ...(field.kind === "choice" ? field.options.map((option) => `  Option: ${option}`) : []),
  ]);
