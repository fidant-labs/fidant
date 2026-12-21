// Lighthouse counts each script's response headers: 452 or 453 bytes from apps/server (2026-12-21).
export const HEADER_BYTES = 453;

const ASSERTION = "resource-summary:script:size";

type Lighthouserc = {
  ci: {
    collect: { url: readonly string[] };
    assert: {
      assertMatrix: readonly {
        matchingUrlPattern?: string;
        assertions: Record<string, readonly [string, { maxNumericValue?: number }]>;
      }[];
    };
  };
};

export type PageScripts = { path: string; bytes: number; budget: number };

/** Lighthouse's script size for each page lighthouserc.json budgets, from the built files, keyed by file name. */
export function pageScripts(
  rc: Lighthouserc,
  files: ReadonlyMap<string, string | Uint8Array>,
): PageScripts[] {
  const pages: PageScripts[] = [];
  for (const url of rc.ci.collect.url) {
    const budgets = rc.ci.assert.assertMatrix
      .filter(
        (m) => m.matchingUrlPattern === undefined || new RegExp(m.matchingUrlPattern).test(url),
      )
      .flatMap((m) => m.assertions[ASSERTION]?.[1].maxNumericValue ?? []);
    if (budgets.length === 0) {
      continue;
    }
    const path = new URL(url).pathname;
    const html = files.get(`pages${path === "/" ? "" : path}/index.html`);
    if (typeof html !== "string") {
      throw new Error(`script-budgets: lighthouserc.json names ${path}, which the build lacks`);
    }
    let bytes = 0;
    for (const src of new Set(html.match(/\/assets\/[\w.-]+\.js\b/g))) {
      const file = files.get(src.slice(1));
      if (file === undefined) {
        throw new Error(`script-budgets: ${path} loads ${src}, which the build lacks`);
      }
      bytes +=
        (typeof file === "string" ? Buffer.byteLength(file) : file.byteLength) + HEADER_BYTES;
    }
    pages.push({ path, bytes, budget: Math.min(...budgets) });
  }
  return pages;
}
