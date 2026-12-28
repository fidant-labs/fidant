import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodeFields,
  encodeFields,
  type Field,
  formFits,
  isChoiceAnswer,
  MAX_FIELDS,
  MAX_LABEL_LENGTH,
  MAX_OPTIONS,
  MAX_TEMPLATE_LENGTH,
  parseTemplate,
  sameFields,
  singleField,
  type Template,
  templateFragment,
  trimFields,
  UnknownFieldKindError,
} from "./form.ts";
import { FORM_PADDED_BYTES, MAX_FROM_LENGTH, padJson } from "./frames.ts";

function body(value: unknown): Uint8Array {
  const out = padJson(value, FORM_PADDED_BYTES);
  assert.ok(out);
  return out;
}

/** A FORM body whose fields are `fields`, as encodeFields lays them out, unchecked. */
function fieldsBody(fields: unknown, group = false): Uint8Array {
  return body({ group, fields });
}

test("a form round-trips through a body of exactly FORM_PADDED_BYTES", () => {
  for (const field of [
    { kind: "file", label: "Your passport" },
    { kind: "text", label: "x".repeat(MAX_LABEL_LENGTH) },
  ] satisfies Field[]) {
    const encoded = encodeFields([field]);
    assert.equal(encoded.length, FORM_PADDED_BYTES);
    assert.deepEqual(decodeFields(encoded), {
      fields: [field],
      group: false,
      number: false,
      from: "",
    });
    assert.deepEqual(decodeFields(encodeFields([field], false, true)), {
      fields: [field],
      group: false,
      number: true,
      from: "",
    });
  }
  const text: Field[] = [{ kind: "text", label: "Lunch" }];
  assert.deepEqual(decodeFields(encodeFields(text, true)), {
    fields: text,
    group: true,
    number: false,
    from: "",
  });
});

test("a group request may ask for files", () => {
  const withFile: Field[] = [
    { kind: "text", label: "Name" },
    { kind: "file", label: "Photo" },
  ];
  assert.deepEqual(decodeFields(encodeFields(withFile, true)), {
    fields: withFile,
    group: true,
    number: false,
    from: "",
  });
});

test("FORM has a number key only when the requester compares the number (0120)", () => {
  const fields: Field[] = [{ kind: "file", label: "Photo" }];
  // Without it, the body is byte for byte the FORM from before 0120.
  assert.deepEqual(encodeFields(fields), fieldsBody([["file", "Photo"]]));
  assert.deepEqual(encodeFields(fields, true), fieldsBody([["file", "Photo"]], true));
  assert.deepEqual(
    encodeFields(fields, false, true),
    body({ group: false, number: true, fields: [["file", "Photo"]] }),
  );
  assert.equal(decodeFields(fieldsBody([["file", "Photo"]])).number, false, "missing is false");
  for (const number of ["true", 1, null, {}]) {
    assert.throws(
      () => decodeFields(body({ group: false, number, fields: [["file", "Photo"]] })),
      (e: unknown) => e instanceof Error && !(e instanceof UnknownFieldKindError),
      JSON.stringify(number),
    );
  }
});

test("FORM has a from key only when the requester gave a name (0145)", () => {
  const fields: Field[] = [{ kind: "file", label: "Photo" }];
  const tuples = [["file", "Photo"]];
  // Without it, the body is byte for byte the FORM from before 0145.
  assert.deepEqual(encodeFields(fields, false, false, ""), fieldsBody(tuples));
  assert.deepEqual(
    encodeFields(fields, false, true, "Anna"),
    body({ group: false, number: true, from: "Anna", fields: tuples }),
  );
  for (const from of ["Anna", "å".repeat(MAX_FROM_LENGTH)]) {
    for (const group of [false, true]) {
      const encoded = encodeFields(fields, group, false, from);
      assert.equal(encoded.length, FORM_PADDED_BYTES);
      assert.deepEqual(decodeFields(encoded), { fields, group, number: false, from });
    }
  }
  for (const from of ["x".repeat(MAX_FROM_LENGTH + 1), "An\nna", "a\u202eb", 5, null, ["Anna"]]) {
    const name = JSON.stringify(from);
    assert.throws(() => encodeFields(fields, false, false, from as string), /invalid form/, name);
    assert.throws(
      () => decodeFields(body({ group: false, from, fields: tuples })),
      /invalid form/,
      name,
    );
    assert.equal(formFits(fields, from as string), false, name);
  }
});

test("encodeFields refuses invalid forms", () => {
  const bad: Field[][] = [
    [],
    Array.from({ length: MAX_FIELDS + 1 }, () => ({ kind: "file", label: "a" })),
    [{ kind: "file", label: "" }],
    [{ kind: "file", label: "a\ud800b" }],
    [{ kind: "file", label: "x".repeat(MAX_LABEL_LENGTH + 1) }],
    [{ kind: "file", label: "a‮b" }],
    [{ kind: "date", label: "a" } as unknown as Field],
  ];
  for (const fields of bad) {
    assert.throws(() => encodeFields(fields), /invalid form/);
  }
});

test("decodeFields refuses malformed bodies", () => {
  for (const value of [
    [["file", "a"]],
    {},
    { fields: [["file", "a"]] },
    { group: "false", fields: [["file", "a"]] },
    { group: false },
    { group: false, fields: {} },
  ]) {
    assert.throws(() => decodeFields(body(value)), /invalid form/, JSON.stringify(value));
  }
  const malformed = [
    "file",
    [],
    ["file"],
    [[1, "a"]],
    [["file"]],
    [["file", ""]],
    [["file", 5]],
    [["file", "x".repeat(MAX_LABEL_LENGTH + 1)]],
    [["file", "a‮b"]],
    [["file", "\udc00"]],
    [["file", "a", "extra"]],
  ];
  for (const value of malformed) {
    assert.throws(
      () => decodeFields(fieldsBody(value)),
      (e: unknown) => e instanceof Error && !(e instanceof UnknownFieldKindError),
      JSON.stringify(value),
    );
  }
  const text = new TextEncoder().encode("[[");
  const broken = new Uint8Array(FORM_PADDED_BYTES);
  new DataView(broken.buffer).setUint16(0, text.length);
  broken.set(text, 2);
  assert.throws(() => decodeFields(broken), SyntaxError);
  const padded = encodeFields([{ kind: "file", label: "a" }]);
  assert.throws(() => decodeFields(padded.subarray(1)), /FORM body has the wrong length/);
  padded[FORM_PADDED_BYTES - 1] = 1;
  assert.throws(() => decodeFields(padded), /FORM padding is not zeros/);
});

test("the worst form of MAX_FIELDS fields fits FORM_PADDED_BYTES", () => {
  for (const char of ["€", '"']) {
    const fields: Field[] = Array.from({ length: MAX_FIELDS }, () => ({
      kind: "text",
      label: char.repeat(MAX_LABEL_LENGTH),
    }));
    for (const [group, number] of [
      [false, false],
      [true, false],
      [false, true],
    ]) {
      assert.deepEqual(
        decodeFields(encodeFields(fields, group, number)),
        { fields, group, number, from: "" },
        char,
      );
    }
  }
});

test("decodeFields takes more fields than MAX_FIELDS, for the caller to refuse", () => {
  const fields: Field[] = Array.from({ length: MAX_FIELDS + 1 }, (_, i) => ({
    kind: i % 2 ? "file" : "text",
    label: String(i),
  }));
  assert.deepEqual(decodeFields(fieldsBody(fields.map((f) => [f.kind, f.label]))), {
    fields,
    group: false,
    number: false,
    from: "",
  });
});

test("decodeFields says a kind it doesn't know needs a newer version", () => {
  assert.throws(
    () => decodeFields(fieldsBody([["date", "Day", "2026-12-08"]])),
    UnknownFieldKindError,
  );
});

test("singleField and sameFields", () => {
  const a: Field = { kind: "file", label: "Report" };
  assert.deepEqual(singleField([a]), a);
  assert.equal(singleField([a, a]), undefined);
  assert.equal(sameFields([a], [{ ...a }]), true);
  assert.equal(sameFields([a], [{ ...a, kind: "text" }]), false);
  assert.equal(sameFields([a], [{ ...a, label: "Other" }]), false);
  assert.equal(sameFields([a], [a, a]), false);
  const c: Field = { kind: "choice", label: "Size", multi: false, options: ["S", "M"] };
  assert.equal(sameFields([c], [{ ...c, options: ["S", "M"] }]), true);
  assert.equal(sameFields([c], [{ ...c, multi: true }]), false);
  assert.equal(sameFields([c], [{ ...c, options: ["M", "S"] }]), false);
  assert.equal(sameFields([c], [{ ...c, options: ["S"] }]), false);
});

const size: Field = { kind: "choice", label: "Size", multi: false, options: ["S", "M", "L"] };

test("a choice field round-trips as [kind, label, multi, options], in a group too", () => {
  const fields: Field[] = [
    size,
    { kind: "choice", label: "Toppings", multi: true, options: ["Cheese", "Ham"] },
    { kind: "text", label: "Name" },
  ];
  const encoded = encodeFields(fields);
  assert.equal(encoded.length, FORM_PADDED_BYTES);
  assert.deepEqual(decodeFields(encoded), { fields, group: false, number: false, from: "" });
  assert.deepEqual(decodeFields(encodeFields(fields, true)), {
    fields,
    group: true,
    number: false,
    from: "",
  });
  assert.deepEqual(decodeFields(fieldsBody([["choice", "Size", false, ["S", "M", "L"]]])).fields, [
    size,
  ]);
});

test("encodeFields and decodeFields refuse invalid choice fields", () => {
  const options = (list: unknown): Field => ({ ...size, options: list as string[] });
  const bad: Field[] = [
    options([]),
    options(Array.from({ length: MAX_OPTIONS + 1 }, (_, i) => String(i))),
    options(["S", "S"]),
    options(["S", ""]),
    options(["S", "a\nb"]),
    options(["x".repeat(MAX_LABEL_LENGTH + 1)]),
    options(["a\ud800"]),
    options(["S", 5]),
    { ...size, multi: "no" as unknown as boolean },
    { ...size, label: "" },
  ];
  for (const field of bad) {
    assert.throws(() => encodeFields([field]), /invalid form/, JSON.stringify(field));
    assert.equal(formFits([field]), false);
    const entry = [
      "choice",
      field.label,
      (field as typeof size).multi,
      (field as typeof size).options,
    ];
    assert.throws(
      () => decodeFields(fieldsBody([entry])),
      (e: unknown) => e instanceof Error && !(e instanceof UnknownFieldKindError),
      JSON.stringify(entry),
    );
  }
  for (const entry of [
    ["choice", "Size", false],
    ["choice", "Size", ["S"]],
    ["choice", "Size", false, "S"],
    ["choice", "Size", false, ["S"], "extra"],
    ["text", "Name", false, ["S"]],
  ]) {
    assert.throws(
      () => decodeFields(fieldsBody([entry])),
      (e: unknown) => e instanceof Error && !(e instanceof UnknownFieldKindError),
      JSON.stringify(entry),
    );
  }
});

test("formFits says whether a form fits FORM_PADDED_BYTES", () => {
  const big = (n: number): Field[] =>
    Array.from({ length: n }, (_, i) => ({
      kind: "choice",
      label: `Field ${i}`,
      multi: true,
      options: Array.from({ length: MAX_OPTIONS }, (_, j) => `${"€".repeat(20)}${j}`),
    }));
  assert.equal(formFits(big(1)), false);
  assert.throws(() => encodeFields(big(1)), /does not fit/);
  assert.equal(formFits([size]), true);
  assert.equal(formFits([{ kind: "file", label: "Photo" }]), true);
});

test("formFits measures the longest FORM, one person's with number (0120)", () => {
  // A choice whose options fill one person's FORM without `number` to the last byte that fits.
  const json = (options: string[]) =>
    JSON.stringify({ group: false, fields: [["choice", "c", false, options]] }).length;
  const room = FORM_PADDED_BYTES - 2;
  const options: string[] = [];
  while (json(options) < room) {
    const i = String(options.length);
    // Each option costs its length and 3 bytes: quotes and a comma.
    const length = Math.min(MAX_LABEL_LENGTH, room - json(options) - 3);
    options.push(i.padEnd(Math.max(length, i.length), "x"));
  }
  assert.equal(json(options), room);
  const fields: Field[] = [{ kind: "choice", label: "c", multi: false, options }];
  assert.ok(encodeFields(fields));
  assert.ok(encodeFields(fields, true), "a group's FORM is one byte shorter");
  assert.throws(() => encodeFields(fields, false, true), /does not fit/);
  assert.equal(formFits(fields), false);
  assert.equal(formFits([{ ...fields[0], options: options.slice(0, -1) } as Field]), true);
});

test("formFits counts the requester's name (0145)", () => {
  const labels = (char: string): Field[] =>
    Array.from({ length: MAX_FIELDS }, () => ({
      kind: "text",
      label: char.repeat(MAX_LABEL_LENGTH),
    }));
  assert.equal(formFits(labels("å"), "å".repeat(MAX_FROM_LENGTH)), true);
  assert.equal(formFits(labels("€")), true);
  assert.equal(formFits(labels("€"), "€".repeat(MAX_FROM_LENGTH)), false);
});

test("isChoiceAnswer takes the field's options, one per line, in its order", () => {
  const multi = { ...size, multi: true } as const;
  assert.equal(isChoiceAnswer(size, "M"), true);
  assert.equal(isChoiceAnswer(multi, "M"), true);
  assert.equal(isChoiceAnswer(multi, "S\nL"), true);
  assert.equal(isChoiceAnswer(multi, "S\nM\nL"), true);
  for (const [field, text] of [
    [size, ""],
    [multi, ""],
    [size, "XL"],
    [multi, "S\nXL"],
    [size, "S\nM"],
    [multi, "S\nS"],
    [multi, "L\nS"],
    [multi, "S\n"],
    [size, "s"],
    [size, "M "],
  ] as const) {
    assert.equal(isChoiceAnswer(field, text), false, JSON.stringify([field.multi, text]));
  }
});

/** A template fragment for `template`, encoded as templateFragment does but unchecked. */
function hash(template: unknown): string {
  return `#t=${encodeURIComponent(JSON.stringify(template))}`;
}

test("a template round-trips through its fragment", () => {
  const fields: Field[] = [
    { kind: "file", label: "Passport" },
    { kind: "text", label: 'Your name, "quoted" & 100% åäö 🙂' },
    { kind: "choice", label: "Size", multi: false, options: ["S", "M"] },
    { kind: "choice", label: "Toppings", multi: true, options: ["Ham", "Egg"] },
  ];
  for (const group of [false, true]) {
    assert.deepEqual(parseTemplate(templateFragment({ fields, group })), { fields, group });
  }
});

test("templateFragment leaves no mark that a shell could act on, and a link that has them still reads", () => {
  const fields: Field[] = [{ kind: "text", label: "Wow! It's (really) 5*, $1 `x`" }];
  const fragment = templateFragment({ fields, group: false });
  assert.match(fragment, /^#t=[\w.%-]+$/);
  assert.deepEqual(parseTemplate(fragment), { fields, group: false });
  assert.deepEqual(parseTemplate(hash({ v: 1, fields })), { fields, group: false });
});

test("templateFragment writes options only for a choice, and multi and group only when true", () => {
  const json = (fields: Field[], group = false) =>
    JSON.parse(decodeURIComponent(templateFragment({ fields, group }).slice(3))) as unknown;
  assert.deepEqual(
    json([
      { kind: "file", label: "a" },
      { kind: "choice", label: "b", multi: false, options: ["x"] },
      { kind: "choice", label: "c", multi: true, options: ["y"] },
    ]),
    {
      v: 1,
      fields: [
        { kind: "file", label: "a" },
        { kind: "choice", label: "b", options: ["x"] },
        { kind: "choice", label: "c", options: ["y"], multi: true },
      ],
    },
  );
  const file = { kind: "file", label: "a" } as const;
  assert.deepEqual(json([file], true), { v: 1, group: true, fields: [file] });
});

test("a hand-written template link reads as the browser encodes it", () => {
  const raw =
    '{"v":1,"fields":[{"kind":"text","label":"Your name å 🙂"},' +
    '{"kind":"choice","label":"Pick one","options":["Yes please","No"],"multi":true}]}';
  const expected: Template = {
    group: false,
    fields: [
      { kind: "text", label: "Your name å 🙂" },
      { kind: "choice", label: "Pick one", multi: true, options: ["Yes please", "No"] },
    ],
  };
  assert.deepEqual(parseTemplate(new URL(`https://fidant.se/request#t=${raw}`).hash), expected);
  assert.deepEqual(parseTemplate(`#t=${encodeURIComponent(raw)}`), expected);
});

test("parseTemplate reads a group, false when left out", () => {
  const fields = [{ kind: "file", label: "a" }];
  assert.deepEqual(parseTemplate(hash({ v: 1, group: true, fields })), { fields, group: true });
  assert.deepEqual(parseTemplate(hash({ v: 1, group: false, fields })), { fields, group: false });
  assert.deepEqual(parseTemplate(hash({ v: 1, fields })), { fields, group: false });
});

test("a group's max goes along when it isn't the most a link takes", () => {
  const fields: Field[] = [{ kind: "file", label: "a" }];
  for (const max of [1, 8, 99]) {
    const template = { fields, group: true, max };
    assert.deepEqual(parseTemplate(templateFragment(template)), template);
  }
  const without = templateFragment({ fields, group: true });
  for (const max of [100, 0, 101, 1.5, Number.NaN]) {
    assert.equal(templateFragment({ fields, group: true, max }), without, `${max}`);
  }
  assert.equal(
    templateFragment({ fields, group: false, max: 8 }),
    templateFragment({ fields, group: false }),
  );
  assert.deepEqual(parseTemplate(hash({ v: 1, group: true, max: 100, fields })), {
    fields,
    group: true,
    max: 100,
  });
});

test("parseTemplate says when the hash holds no template", () => {
  for (const h of ["", "#", "#x=1", "#T={}", "t={}"]) {
    assert.equal(parseTemplate(h), undefined, h);
  }
});

test("parseTemplate refuses an invalid template, all or nothing", () => {
  const file = { kind: "file", label: "a" };
  const bad = [
    `#t={"v":1,"fields":[{"kind":"text","label":"100%"}]}`,
    "#t=",
    "#t=not json",
    hash(null),
    hash([1, [file]]),
    hash({ fields: [file] }),
    hash({ v: 2, fields: [file] }),
    hash({ v: "1", fields: [file] }),
    hash({ v: 1 }),
    hash({ v: 1, group: "yes", fields: [file] }),
    hash({ v: 1, group: 1, fields: [file] }),
    hash({ v: 1, group: null, fields: [file] }),
    ...[0, 101, -1, 1.5, "8", "eight", null, true, [8]].map((max) =>
      hash({ v: 1, group: true, max, fields: [file] }),
    ),
    hash({ v: 1, max: 8, fields: [file] }),
    hash({ v: 1, group: false, max: 8, fields: [file] }),
    hash({ v: 1, fields: [] }),
    hash({ v: 1, fields: [file, ["file", "a"]] }),
    hash({ v: 1, fields: [{ kind: "date", label: "a" }] }),
    hash({ v: 1, fields: [{ label: "a" }] }),
    hash({ v: 1, fields: [{ kind: "file" }] }),
    hash({ v: 1, fields: [{ kind: "file", label: 1 }] }),
    hash({ v: 1, fields: [{ kind: "file", label: "" }] }),
    hash({ v: 1, fields: [{ kind: "choice", label: "a" }] }),
    hash({ v: 1, fields: [{ kind: "choice", label: "a", options: "x" }] }),
    hash({ v: 1, fields: [{ kind: "choice", label: "a", options: [] }] }),
    hash({ v: 1, fields: [{ kind: "choice", label: "a", options: ["x", "x"] }] }),
    hash({ v: 1, fields: [{ kind: "choice", label: "a", options: ["x", 1] }] }),
    hash({ v: 1, fields: [{ kind: "choice", label: "a", options: ["x"], multi: "yes" }] }),
    hash({ v: 1, fields: Array.from({ length: MAX_FIELDS + 1 }, () => file) }),
    hash({
      v: 1,
      fields: [
        {
          kind: "choice",
          label: "a",
          options: Array.from({ length: MAX_OPTIONS }, (_, i) => `${i}`.padEnd(50, "x")),
        },
      ],
    }),
  ];
  for (const h of bad) {
    assert.ok(h.length <= MAX_TEMPLATE_LENGTH, h);
    assert.equal(parseTemplate(h), "invalid", h);
  }
});

test("parseTemplate refuses a fragment over MAX_TEMPLATE_LENGTH before decoding it", () => {
  const fits = hash({ v: 1, fields: [{ kind: "file", label: "a", pad: "" }] });
  const pad = "x".repeat(MAX_TEMPLATE_LENGTH - (fits.length - 3));
  assert.deepEqual(parseTemplate(hash({ v: 1, fields: [{ kind: "file", label: "a", pad }] })), {
    group: false,
    fields: [{ kind: "file", label: "a" }],
  });
  const over = hash({ v: 1, fields: [{ kind: "file", label: "a", pad: `${pad}x` }] });
  assert.equal(parseTemplate(over), "invalid");
  assert.equal(parseTemplate(`#t=${"%".repeat(MAX_TEMPLATE_LENGTH + 1)}`), "invalid");
});

test("parseTemplate ignores keys it doesn't know", () => {
  assert.deepEqual(
    parseTemplate(
      hash({
        v: 1,
        note: "hi",
        fields: [
          { kind: "text", label: "a", hint: "x", options: ["ignored"] },
          { kind: "choice", label: "b", options: ["x"], multi: false, help: 1 },
        ],
      }),
    ),
    {
      group: false,
      fields: [
        { kind: "text", label: "a" },
        { kind: "choice", label: "b", multi: false, options: ["x"] },
      ],
    },
  );
});

test("trimFields trims labels and options, and changes nothing else", () => {
  assert.deepEqual(
    trimFields([
      { kind: "file", label: " ID " },
      { kind: "choice", label: "Size ", multi: true, options: [" S", "M", "M "] },
    ]),
    [
      { kind: "file", label: "ID" },
      { kind: "choice", label: "Size", multi: true, options: ["S", "M", "M"] },
    ],
  );
});
