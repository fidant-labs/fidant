// Pages use the primitives in components/ui/ as they are (docs/decisions/0155-pages-built-from-patterns.md).

import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parseSync } from "vite";

/** What a page may add to a primitive: where it sits and how much room it takes there, never how it looks or lays out its inside. */
const LAYOUT = [
  /^m[xytrblse]?-/, // margin
  /^(w|min-w|max-w|basis)-|^h-full$/, // size
  /^(block|contents|hidden|invisible|sr-only|not-sr-only)$/, // whether it shows
  /^(grow|shrink)(-\d+)?$|^flex-(\d+|auto|initial|none)$/, // its share of a row
  /^(col|row|order|self|justify-self|place-self)-|^\[grid-area:/, // its place in a row or a grid
  /^(static|relative|absolute|fixed|sticky)$|^(top|right|bottom|left|inset|start|end|z)-/, // position
  /^transition-none$/, // a control that moves into place at once
];
const isLayout = (name: string) => {
  const utility = name.replace(/^(?:[\w-]+(?:\[[^\]]*\])?:)+/, "").replace(/^-/, "");
  return LAYOUT.some((allowed) => allowed.test(utility));
};

type Node = { type: string; [key: string]: unknown };
const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value;
const childrenOf = (node: Node) => Object.values(node).flat().filter(isNode);
const all = (node: Node): Node[] => [node, ...childrenOf(node).flatMap(all)];

/** What a page adds to primitives in `code` that isn't a layout class, or that can't be read there. */
function restyles(code: string): string[] {
  const { program, errors } = parseSync("page.tsx", code);
  assert.deepEqual(errors, []);
  const nodes = all(program as unknown as Node);
  const primitives = new Set(
    nodes
      .filter((n) => n.type === "ImportDeclaration")
      .filter((n) => String((n.source as Node).value).includes("components/ui/"))
      .flatMap((n) => (n.specifiers as Node[]).map((s) => (s.local as Node).name)),
  );
  const isPrimitive = (n: Node) => primitives.has(n.name);
  const isVariants = (n: Node) =>
    n.type === "CallExpression" && /Variants$/.test(String((n.callee as Node).name));
  const text = (n: Node) => code.slice(Number(n.start), Number(n.end));
  const words = (value: string) => value.split(/\s+/).filter(Boolean);
  /** The class names an expression can give, or its code where they aren't written out. */
  const classes = (n: Node): string[] => {
    if (isVariants(n)) {
      return []; // Its variants are the primitive's own look; `added` reads its class.
    }
    switch (n.type) {
      case "Literal":
        return typeof n.value === "string" ? words(n.value) : [];
      case "TemplateLiteral":
        return [
          ...(n.quasis as { value: { cooked: string } }[]).flatMap((q) => words(q.value.cooked)),
          ...(n.expressions as Node[]).flatMap(classes),
        ];
      case "JSXExpressionContainer":
        return classes(n.expression as Node);
      case "ConditionalExpression":
        return [n.consequent as Node, n.alternate as Node].flatMap(classes);
      case "LogicalExpression":
        return n.operator === "&&"
          ? classes(n.right as Node)
          : [n.left as Node, n.right as Node].flatMap(classes);
      case "CallExpression":
        return (n.arguments as Node[]).flatMap(classes);
      default:
        return n.name === "undefined" ? [] : [text(n)];
    }
  };
  /** What props or buttonVariants() options add: classes, or a `style` or a spread as it stands. */
  const added = (props: Node[]) =>
    props.flatMap((prop) => {
      const name = String(((prop.name ?? prop.key) as Node | undefined)?.name);
      return /^class(Name)?$/.test(name)
        ? classes(prop.value as Node)
        : /Spread/.test(prop.type) || name === "style"
          ? [text(prop)]
          : [];
    });
  const elements = nodes.filter((n) => n.type === "JSXOpeningElement");
  /** The class attributes that make another element, such as a link, look like a button. */
  const borrowed = elements
    .filter((n) => !isPrimitive(n.name as Node))
    .flatMap((n) => n.attributes as Node[])
    .filter((a) => /^class(Name)?$/.test(String((a.name as Node | undefined)?.name)))
    .filter((a) => all(a).some(isVariants));
  const readable = new Set(borrowed.flatMap(all));
  return [
    ...elements
      .filter((n) => isPrimitive(n.name as Node))
      .flatMap((n) => added(n.attributes as Node[])),
    ...added(borrowed),
    ...nodes.filter(isVariants).flatMap(
      (call) =>
        readable.has(call)
          ? (call.arguments as Node[]).flatMap((options) =>
              options.type === "ObjectExpression"
                ? added(options.properties as Node[])
                : [text(options)],
            )
          : [text(call)], // Kept in a variable, so what a page adds to it can't be read.
    ),
  ].filter((name) => !isLayout(name));
}

test("no page restyles a primitive from components/ui/", () => {
  const files = globSync("**/*.tsx", { cwd: import.meta.dirname });
  assert.ok(files.length > 20);
  const found = files.flatMap((file) =>
    restyles(readFileSync(new URL(file, import.meta.url), "utf8")).map(
      (name) => `src/pages/${file}: ${name}`,
    ),
  );
  assert.deepEqual(
    found,
    [],
    "A page passes these to a primitive from components/ui/, but may pass only layout classes " +
      "(LAYOUT in this file), written out in its class attribute. For another look, use or extend a pattern in " +
      "src/components/, or add a variant to the primitive (docs/decisions/0155-pages-built-from-patterns.md).",
  );
});

test("a restyle is found however the class is written", () => {
  const page = (jsx: string) =>
    restyles(`
      import { cn } from "cn";
      import { Button, buttonVariants } from "#components/ui/button";
      export const page = (on, extra) => ${jsx};
    `);
  assert.deepEqual(
    page(
      '<Button className="mt-4 sm:w-auto -mx-1 shrink-0 grow place-self-end [grid-area:1/1]" />',
    ),
    [],
  );
  assert.deepEqual(page('<Button className="mt-4 h-14 dark:bg-card" />'), ["h-14", "dark:bg-card"]);
  assert.deepEqual(page('<Button className="gap-3 flex-col items-start" />'), [
    "gap-3",
    "flex-col",
    "items-start",
  ]);
  assert.deepEqual(page('<Button class="font-mono" />'), ["font-mono"]);
  assert.deepEqual(page(`<Button className={\`mt-4 \${on ? "" : "rounded-xl"}\`} />`), [
    "rounded-xl",
  ]);
  assert.deepEqual(page('<Button className={cn("mt-4", on && "text-base")} />'), ["text-base"]);
  assert.deepEqual(page("<Button className={extra} />"), ["extra"]);
  assert.deepEqual(page("<Button {...extra} />"), ["{...extra}"]);
  assert.deepEqual(page("<Button style={extra} />"), ["style={extra}"]);
  assert.deepEqual(page('<a class={cn(buttonVariants({ size: "lg" }), "px-6")} />'), ["px-6"]);
  assert.deepEqual(page('<a class={buttonVariants({ size: "lg", className: "mt-4 h-14" })} />'), [
    "h-14",
  ]);
  assert.deepEqual(page("<a class={buttonVariants({ ...extra })} />"), ["...extra"]);
  assert.deepEqual(page('<a class={buttonVariants({ size: "lg" })} />'), []);
  assert.deepEqual(page('[buttonVariants({ size: "lg" })].map((cls) => <a class={cls} />)'), [
    'buttonVariants({ size: "lg" })',
  ]);
  assert.deepEqual(page('<div class="rounded-xl" style={extra} {...extra} />'), []);
});
