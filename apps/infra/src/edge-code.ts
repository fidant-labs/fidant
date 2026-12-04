import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const edgeFunctionFile = fileURLToPath(new URL("../edge/site.js", import.meta.url));

/**
 * The source without indentation, blank lines or whole-line comments, since CloudFront takes at
 * most 10 KB. Every other line stays as it is, so automatic semicolons fall where they did. It
 * refuses a line inside a multi-line string or template literal, whose text the trim would change.
 */
export function compactEdge(source: string): string {
  if (source.includes("\r")) {
    throw new Error("the source has a carriage return");
  }
  const lines = source.split("\n");
  lines.forEach((line, i) => {
    if (line.split("`").length % 2 === 0 || line.endsWith("\\")) {
      throw new Error(`line ${i + 1} continues a string onto the next line`);
    }
  });
  return lines
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("//"))
    .join("\n");
}

/** Exactly the code CloudFront gets for each distribution's function. */
export const edgeFunctionCode = compactEdge(readFileSync(edgeFunctionFile, "utf8"));
