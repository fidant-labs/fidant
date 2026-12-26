// Joins class names. Of the Tailwind classes that set the same thing, only the last one stays, as with
// the `cn` package, which is 27 kB. cn.test.ts compares the two on every class in src/.

import type { ComponentProps } from "preact";

/** What each class sets. The first match counts. */
const SETS: readonly (readonly [RegExp, string])[] = [
  [/^(block|contents|flex|grid|hidden|inline(-block|-flex)?|table)$/, "display"],
  [/^(absolute|fixed|relative|static|sticky)$/, "position"],
  [/^(in)?visible$/, "visibility"],
  [/^(not-)?sr-only$/, "sr-only"],
  [/^(no-)?underline$/, "underline"],
  [/^flex-(col|row)(-reverse)?$/, "flex-direction"],
  [/^flex-(no)?wrap$/, "flex-wrap"],
  [/^(border|decoration)-(dashed|dotted|solid|wavy)$/, "$1-style"],
  [/^outline-none$/, "outline-style"],
  [/^border-collapse$/, "border-collapse"],
  [/^text-(left|center|right|start|end)$/, "text-align"],
  [/^text-(balance|pretty|wrap|nowrap)$/, "text-wrap"],
  [/^text-(xs|sm|base|lg|\d?xl|\[(length:|[\d.]+(rem|em|px)\]).*)(\/.+)?$/, "font-size"],
  [/^font-(normal|medium|semibold|bold)$/, "font-weight"],
  [/^(border|ring|outline|decoration)(-\d+|-\[\d+px\])?$/, "$1-width"],
  [/^stroke-\d+$/, "stroke-width"],
  [/^border-([trbl])(-\d+)?$/, "border-width-$1"],
  [/^bg-(clip|linear)-.+$/, "bg-$1"],
  [/^\[([\w-]+):.+\]$/, "[$1]"],
  [/^animate-(none|spin|ping|pulse|bounce)$/, "animate"],
  [/^content-(none|\[.+\])$/, "content"],
  [/^(rounded(-[trbl])?|shadow|grow|shrink|transition|resize)(-.+)?$/, "$1"],
  [
    /^-?([pm][xytrblse]?|(min-|max-)?[wh]|size|gap(-[xy])?|inset(-[xy])?|top|right|bottom|left|translate-[xy]|overflow(-[xy])?|flex|basis|items|justify(-items)?|(col|row)-start|grid-cols|text|leading|tracking|font|bg|fill|border|ring|outline(-offset)?|decoration|opacity|cursor|select|pointer-events|whitespace|align|duration|ease|list|scroll-mt|underline-offset|z)-.+$/,
    "$1",
  ],
];

/** What else a class for the first sets. */
const ALSO: Readonly<Record<string, string>> = {
  p: "px py pt pr pb pl ps pe",
  px: "pr pl ps pe",
  py: "pt pb",
  m: "mx my mt mr mb ml ms me",
  mx: "mr ml ms me",
  my: "mt mb",
  size: "w h",
  gap: "gap-x gap-y",
  inset: "inset-x inset-y top right bottom left",
  "inset-x": "right left",
  "inset-y": "top bottom",
  overflow: "overflow-x overflow-y",
  flex: "basis grow shrink",
  rounded: "rounded-t rounded-r rounded-b rounded-l",
  "border-width": "border-width-t border-width-r border-width-b border-width-l",
  "font-size": "leading",
};

/** A class's variants, such as `dark:hover:`, and what follows them. */
const PARTS = /^((?:(?:\[[^\]]*\]|\([^)]*\)|[^:[(])+:)*)(.+)$/;

const merged = new Map<string, string>();

export function cn(...inputs: (ComponentProps<"div">["className"] | false | null)[]): string {
  const all = inputs.filter(Boolean).join(" ");
  let kept = merged.get(all);
  if (kept === undefined) {
    const taken = new Set<string>();
    kept = "";
    for (const name of all.split(" ").reverse()) {
      const [, variants = "", utility = ""] = PARTS.exec(name) ?? [];
      const [pattern, sets] = SETS.find(([p]) => p.test(utility)) ?? [];
      if (pattern && sets) {
        const what = utility.replace(pattern, sets);
        if (taken.has(variants + what)) {
          continue;
        }
        for (const each of [what, ...(ALSO[what]?.split(" ") ?? [])]) {
          taken.add(variants + each);
        }
      }
      kept = kept ? `${name} ${kept}` : name;
    }
    merged.set(all, kept);
  }
  return kept;
}
