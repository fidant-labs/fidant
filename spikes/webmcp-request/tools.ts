// The four WebMCP tools, registered on the real request page from outside it. They press the page's
// own buttons and fill its own inputs, so the page's rules for a form are the ones that decide.
//
// registerTools is passed to Playwright's addInitScript, which sends only its source text to the
// browser: it can use nothing from this module, so the limits come in as its argument.
//
// What no tool may do: make a request link (the user presses Add link), or return or copy one.

export type Limits = { label: number; options: number };

type Tool = {
  name: string;
  description: string;
  inputSchema: object;
  execute(input: Record<string, unknown>): Promise<object>;
};
type ModelContext = { registerTool(tool: Tool): unknown };

export function registerTools(limits: Limits): void {
  // Chrome has it on document, Firefox 159 on navigator.
  const modelContext =
    (document as { modelContext?: ModelContext }).modelContext ??
    (navigator as { modelContext?: ModelContext }).modelContext;
  // ponytail: one look at the path as the document loads, so the tools stay registered when the user
  // moves to another page in this tab. A real version registers when the request page shows.
  if (!modelContext || location.pathname !== "/request") {
    return;
  }

  const query = <E extends HTMLElement>(root: ParentNode, selector: string) => {
    const found = root.querySelector<E>(selector);
    if (!found) {
      throw new Error(`The request page has no ${selector}`);
    }
    return found;
  };
  const addButton = (kind: string) =>
    query<HTMLButtonElement>(document, `button[id$="-add-${kind}"]`);
  const step1 = () => addButton("text").closest("section") as HTMLElement;
  /** Why the form can't become a link yet, in the page's words, or "". */
  const why = () => query(step1(), 'p[id$="-why"]').textContent ?? "";
  const formFields = () => [...step1().querySelectorAll<HTMLFieldSetElement>("fieldset")];
  const describedBy = (element: Element) =>
    document.getElementById(element.getAttribute("aria-describedby") ?? "")?.textContent;
  const fill = (input: HTMLInputElement | undefined, value: string) => {
    if (input) {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };
  // Preact renders in a microtask and runs effects at most 35 ms later, in a timeout of their own.
  // Two waits, so the second one starts after the effects' timeout is queued, even on a busy page.
  const settle = async () => {
    for (let i = 0; i < 2; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  /** The first link locks the form, which turns every input off. */
  const locked = () =>
    step1().querySelector<HTMLInputElement>('input[id*="-label-"]')?.disabled
      ? { error: "The form already has a request link, so it can't change." }
      : undefined;

  /** Why `text` can't be a label or an option, before the page sees it. */
  const textProblem = (text: unknown) =>
    typeof text !== "string" || !text.trim()
      ? "Every label and option must be a text that isn't empty."
      : /[\r\n]/.test(text)
        ? "A label or an option can't have a line break."
        : text.trim().length > limits.label
          ? `A label or an option can have at most ${limits.label} characters.`
          : undefined;

  const addField = async (kind: string, label: string, options: string[] = [], several = false) => {
    const button = addButton(kind);
    if (button.disabled) {
      return { error: describedBy(button) ?? "The page takes no more fields." };
    }
    const before = { count: formFields().length, why: why() };
    button.click();
    await settle();
    const field = formFields()[before.count];
    if (!field) {
      return { error: "The page isn't ready yet. Try again." };
    }
    // A new choice field starts with two options.
    for (let i = 2; i < options.length; i++) {
      query(field, 'button[id*="-add-option-"]').click();
    }
    if (several) {
      query(field, 'input[type="checkbox"]').click();
    }
    await settle();
    fill(query<HTMLInputElement>(field, 'input[id*="-label-"]'), label);
    const inputs = field.querySelectorAll<HTMLInputElement>('input[id*="-option-"]');
    for (const [i, option] of options.entries()) {
      fill(inputs[i], option);
    }
    await settle();
    const refused = field.querySelector('input[aria-invalid="true"]');
    const after = why();
    // What was already missing in the user's own fields isn't this field's error.
    const error = refused ? describedBy(refused) : after !== before.why && after;
    if (error) {
      query(field, 'button[aria-label^="Remove, field"]').click();
      await settle();
      return { error };
    }
    return { added: label, fields: formFields().length };
  };

  const createRequest = async (group: boolean) => {
    const next = [...step1().querySelectorAll("button")].find((b) => b.textContent === "Continue");
    if (!next || next.disabled) {
      return { error: why() };
    }
    next.click();
    // The page moves focus to step 2's heading in the next frame, so wait for it to be done first.
    await new Promise(requestAnimationFrame);
    await settle();
    const who = document.querySelectorAll<HTMLInputElement>('input[type="radio"][name$="-who"]');
    who[group ? 1 : 0]?.click();
    await settle();
    query(who[0]?.form as HTMLFormElement, 'button[type="submit"]').focus();
    return {
      next: "No request link exists yet. The user must check the form and press Add link. Don't press it for them.",
    };
  };

  // One call at a time, since an agent may send several at once and each works on the last field.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = (work: () => Promise<object>) => {
    const result = last.then(() => locked() ?? work());
    last = result.catch(() => {});
    return result;
  };

  const label = {
    type: "string",
    maxLength: limits.label,
    description: "What the sender sees above the field.",
  };
  const tools: Tool[] = [
    ...["file", "text"].map((kind) => ({
      name: `add_${kind}_field`,
      description: `Adds a field at the end of the request form that asks the sender for a ${kind}.`,
      inputSchema: { type: "object", properties: { label }, required: ["label"] },
      execute: (input: Record<string, unknown>) =>
        inTurn(async () => {
          const error = textProblem(input.label);
          return error ? { error } : addField(kind, input.label as string);
        }),
    })),
    {
      name: "add_choice_field",
      description:
        "Adds a field at the end of the request form that asks the sender to pick from a list of options.",
      inputSchema: {
        type: "object",
        properties: {
          label,
          options: {
            type: "array",
            items: { type: "string", maxLength: limits.label },
            minItems: 2,
            maxItems: limits.options,
            uniqueItems: true,
            description: "What the sender can pick from, in this order.",
          },
          several: {
            type: "boolean",
            default: false,
            description: "Whether the sender may pick more than one option.",
          },
        },
        required: ["label", "options"],
      },
      execute: ({ label, options, several }) =>
        inTurn(async () => {
          if (!Array.isArray(options) || options.length < 2 || options.length > limits.options) {
            return { error: `Give 2 to ${limits.options} options.` };
          }
          const error = [label, ...options].map(textProblem).find(Boolean);
          return error
            ? { error }
            : addField("choice", label as string, options as string[], several === true);
        }),
    },
    {
      name: "create_request",
      description:
        "Gets the finished form ready for the user to turn into a request link. Use it last, once every field is there.",
      inputSchema: {
        type: "object",
        properties: {
          group: {
            type: "boolean",
            description:
              "True when many people will answer on the same link, false for one person.",
          },
        },
        required: ["group"],
      },
      execute: ({ group }) =>
        inTurn(async () =>
          typeof group === "boolean"
            ? createRequest(group)
            : { error: "Say whether the request is for a group, true or false." },
        ),
    },
  ];
  for (const tool of tools) {
    modelContext.registerTool(tool);
  }
}
