// Pages use the primitives in components/ui/ as they are (docs/decisions/0155-pages-built-from-patterns.md).

import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { parseSync } from "vite";

/** What a page may add to a primitive: where it sits and how wide it is, never how it looks. */
const LAYOUT = [
  /^m[xytrblse]?-/, // margin
  /^(w|min-w|max-w|basis)-/, // width
  /^(flex|grid|contents|hidden|invisible|sr-only|not-sr-only)$/, // display
  /^(flex|grid|col|row|order)-|^\[grid-area:/, // rows and columns
  /^(gap|gap-x|gap-y|items|justify|self|justify-self)-/, // spacing and alignment in them
  /^(relative|absolute|fixed|sticky)$|^(top|right|bottom|left|inset|start|end|z)-/, // position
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

/** The classes a page adds to primitives in `code` that aren't layout, or that can't be read there. */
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
  /** The class names an expression can give; the arguments of buttonVariants() are its variants. */
  const classes = (n: Node): string[] => {
    switch (n.type) {
      case "Literal":
        return typeof n.value === "string" ? n.value.split(/\s+/).filter(Boolean) : [];
      case "TemplateLiteral":
        return [
          ...(n.quasis as { value: { cooked: string } }[]).flatMap((q) =>
            q.value.cooked.split(/\s+/).filter(Boolean),
          ),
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
        return isPrimitive(n.callee as Node) ? [] : (n.arguments as Node[]).flatMap(classes);
      default:
        return n.name === "undefined" ? [] : [code.slice(Number(n.start), Number(n.end))];
    }
  };
  return nodes
    .filter((n) => n.type === "JSXOpeningElement")
    .flatMap((element) =>
      (element.attributes as Node[])
        .filter((a) => isNode(a.name) && /^class(Name)?$/.test(String(a.name.name)))
        .filter(
          (a) =>
            isPrimitive(element.name as Node) ||
            all(a).some((n) => n.type === "CallExpression" && isPrimitive(n.callee as Node)),
        )
        .flatMap((a) => classes(a.value as Node)),
    )
    .filter((name) => !isLayout(name));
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
      "(LAYOUT in this file), written out in place. For another look, use or extend a pattern in " +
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
  assert.deepEqual(page('<Button className="mt-4 sm:w-auto -mx-1 [grid-area:1/1]" />'), []);
  assert.deepEqual(page('<Button className="mt-4 h-14 dark:bg-card" />'), ["h-14", "dark:bg-card"]);
  assert.deepEqual(page('<Button class="font-mono" />'), ["font-mono"]);
  assert.deepEqual(page(`<Button className={\`mt-4 \${on ? "" : "rounded-xl"}\`} />`), [
    "rounded-xl",
  ]);
  assert.deepEqual(page('<Button className={cn("mt-4", on && "text-base")} />'), ["text-base"]);
  assert.deepEqual(page("<Button className={extra} />"), ["extra"]);
  assert.deepEqual(page('<a class={cn(buttonVariants({ size: "lg" }), "px-6")} />'), ["px-6"]);
  assert.deepEqual(page('<a class={buttonVariants({ size: "lg" })} />'), []);
  assert.deepEqual(page('<div class="rounded-xl" />'), []);
});
