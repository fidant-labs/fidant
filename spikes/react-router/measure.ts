// Hand-run size measurement. Builds each variant twice (as shipped, and with SPLIT=1, which puts the
// router and compat in chunks of their own), serves each shipped build with `vite preview` stripped
// of compression, and reads Lighthouse's `resource-summary:script:size` for each page, the number
// apps/web/lighthouserc.json budgets. Then builds apps/web at this commit, serves it with
// apps/server on port 8444 as `pnpm lighthouse` does, reads the same number for its pages, and
// projects each router's delta onto them against the 182000-byte budget. Writes
// results/<date>-sizes.json and prints the tables. Fails when Lighthouse's script bytes don't match
// the files on disk.

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { chromium } from "@playwright/test";
import lighthouse from "lighthouse";
import { preview } from "vite";

const root = import.meta.dirname;
const repo = resolve(root, "../..");
const variants = ["none", "rr", "iso"] as const;
type Variant = (typeof variants)[number];
const pages = ["/", "/apps/slack", "/sv"];
const webPages = ["/", "/about", "/apps/slack", "/sv"];
const budget = 182000;
const debugPort = 9333;

type Sizes = { raw: number; gzip: number; brotli: number };
type PageSize = {
  /** Lighthouse's resource-summary:script:size: transferred bytes, response headers included. */
  lighthouse: number;
  /** The fetched scripts' bytes on disk, which Lighthouse's resourceSize must equal. */
  files: Record<string, Sizes>;
  total: Sizes;
};

function sizes(buf: Buffer): Sizes {
  return {
    raw: buf.length,
    gzip: gzipSync(buf, { level: 9 }).length,
    brotli: brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  };
}

function sum(list: Sizes[]): Sizes {
  return list.reduce(
    (a, b) => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip, brotli: a.brotli + b.brotli }),
    {
      raw: 0,
      gzip: 0,
      brotli: 0,
    },
  );
}

const version = (dir: string) =>
  (JSON.parse(readFileSync(resolve(dir, "package.json"), "utf8")) as { version: string }).version;

const browser = await chromium.launch({
  args: [`--remote-debugging-port=${debugPort}`, "--ignore-certificate-errors"],
});

/** Runs Lighthouse on `url` and checks its script bytes against the files under `dist`. */
async function measure(url: string, dist: string): Promise<PageSize> {
  const result = await lighthouse(url, {
    port: debugPort,
    output: "json",
    logLevel: "error",
    onlyAudits: ["resource-summary", "network-requests"],
    // Sizes don't depend on throttling; the budget counts bytes, not time.
    throttlingMethod: "provided",
  });
  const lhr = result?.lhr;
  if (!lhr) {
    throw new Error(`Lighthouse gave no result for ${url}`);
  }
  if (lhr.runtimeError) {
    throw new Error(`Lighthouse failed on ${url}: ${lhr.runtimeError.message}`);
  }
  const summary = lhr.audits["resource-summary"]?.details as
    | { items: { resourceType: string; transferSize: number }[] }
    | undefined;
  const script = summary?.items.find((i) => i.resourceType === "script")?.transferSize;
  const requests = lhr.audits["network-requests"]?.details as
    | {
        items: {
          url: string;
          resourceType: string;
          transferSize: number;
          resourceSize: number;
          protocol?: string;
        }[];
      }
    | undefined;
  if (script === undefined || !requests) {
    throw new Error(`No script size or network requests for ${url}`);
  }
  const scripts = requests.items.filter((r) => r.resourceType === "Script");
  const files: Record<string, Sizes> = {};
  for (const r of scripts) {
    const path = new URL(r.url).pathname;
    const buf = readFileSync(resolve(dist, `.${path}`));
    if (r.resourceSize !== buf.length) {
      throw new Error(
        `${url}: Lighthouse says ${path} is ${r.resourceSize} bytes, the file is ${buf.length}`,
      );
    }
    // More than headers over the body means the response was compressed or padded.
    if (r.transferSize < buf.length || r.transferSize - buf.length > 1000) {
      throw new Error(
        `${url}: ${path} transferred ${r.transferSize} bytes for a ${buf.length}-byte file`,
      );
    }
    files[path] = sizes(buf);
  }
  const transferred = scripts.reduce((a, r) => a + r.transferSize, 0);
  if (transferred !== script) {
    throw new Error(
      `${url}: resource-summary says ${script} script bytes, the requests ${transferred}`,
    );
  }
  return { lighthouse: script, files, total: sum(Object.values(files)) };
}

function bytes(sizes: Record<string, PageSize>, page: string) {
  const size = sizes[page];
  if (!size) {
    throw new Error(`No measurement of ${page}`);
  }
  return size.lighthouse;
}

const bundle = (variant: Variant, split: boolean) =>
  execFileSync("pnpm", ["exec", "vite", "build", "--mode", variant, "--logLevel", "error"], {
    cwd: root,
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, SPLIT: split ? "1" : "" },
  });

const measured = {} as Record<Variant, Record<string, PageSize>>;
const split = {} as Record<Variant, Record<string, Sizes>>;

try {
  for (const variant of variants) {
    bundle(variant, false);
    bundle(variant, true);
    const assets = resolve(root, "dist", `${variant}-split`, "assets");
    split[variant] = {};
    for (const chunk of ["router", "compat"]) {
      const file = readdirSync(assets).find((f) => f.startsWith(`${chunk}-`));
      if (file) {
        split[variant][chunk] = sizes(readFileSync(resolve(assets, file)));
      }
    }

    const server = await preview({
      root,
      mode: variant,
      logLevel: "warn",
      preview: { port: 0, open: false },
      // vite preview gzips text responses (@polka/compression); apps/web's server and
      // `pnpm lighthouse` send none, so the budget counts uncompressed bytes.
      plugins: [
        {
          name: "no-compression",
          configurePreviewServer(s) {
            s.middlewares.use((req, _res, next) => {
              delete req.headers["accept-encoding"];
              next();
            });
          },
        },
      ],
    });
    const base = server.resolvedUrls?.local[0]?.replace(/\/$/, "");
    if (!base) {
      throw new Error(`vite preview for ${variant} gave no address`);
    }
    try {
      measured[variant] = {};
      for (const page of pages) {
        measured[variant][page] = await measure(base + page, resolve(root, "dist", variant));
      }
    } finally {
      await server.close();
    }
  }

  // apps/web at this commit, served as `pnpm lighthouse` serves it.
  const busy = await new Promise<boolean>((done) =>
    connect(8444, "localhost")
      .on("connect", () => done(true))
      .on("error", () => done(false)),
  );
  if (busy) {
    throw new Error("Port 8444 is in use. Stop what holds it before measuring.");
  }
  execFileSync("pnpm", ["--filter", "@fidant/web", "build"], {
    cwd: repo,
    stdio: ["ignore", "ignore", "inherit"],
  });
  const web: Record<string, PageSize> = {};
  const server: ChildProcess = spawn("node", ["src/main.ts"], {
    cwd: resolve(repo, "apps/server"),
    env: { ...process.env, PORT: "8444" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    await new Promise<void>((ready, fail) => {
      server.stdout?.on("data", (d: Buffer) => d.toString().includes("listening") && ready());
      server.on("exit", (code) => fail(new Error(`apps/server exited with ${code}`)));
    });
    for (const page of webPages) {
      web[page] = await measure(`https://localhost:8444${page}`, resolve(repo, "apps/web/dist"));
    }
  } finally {
    server.kill();
  }

  // A router's cost on a page: its variant's Lighthouse bytes minus the control's. apps/web ships
  // preact/compat today, so today's cost leaves out the compat chunk; after FID-899 drops compat
  // from apps/web, React Router brings it back and the full delta counts. Every page takes
  // /apps/slack's delta: the routed variants load the Slack page lazily, so on / and /sv they drop
  // its code, which apps/web's main script still holds. On /apps/slack both sides hold it.
  const compat = split.rr.compat?.raw ?? 0;
  const delta = (variant: Variant, page: string) =>
    bytes(measured[variant], page) - bytes(measured.none, page);
  const routerPage = "/apps/slack";
  const projection = webPages.map((page) => {
    const baseline = bytes(web, page);
    const rr = delta("rr", routerPage);
    const iso = delta("iso", routerPage);
    return {
      page,
      deltaFrom: routerPage,
      baseline,
      rrToday: baseline + rr - compat,
      rrAfterFid899: baseline + rr,
      isoToday: baseline + iso,
      isoAfterFid899: baseline + iso,
      budget,
    };
  });

  const versions = {
    preact: version(resolve(root, "node_modules/preact")),
    "preact-iso": version(resolve(root, "node_modules/preact-iso")),
    "react-router": version(resolve(root, "node_modules/react-router")),
    "@preact/compat (react alias)": version(resolve(root, "node_modules/react")),
    vite: version(resolve(root, "node_modules/vite")),
    lighthouse: version(resolve(root, "node_modules/lighthouse")),
    chromium: browser.version(),
  };
  const date = new Date().toISOString().slice(0, 10);
  const out = {
    date,
    versions,
    method: [
      "Lighthouse (node API) on Playwright's Chromium, audits resource-summary and network-requests, no throttling.",
      "Spike variants served by `vite preview` with Accept-Encoding stripped, so nothing is compressed; apps/web built at this commit and served by apps/server on https://localhost:8444, which compresses nothing.",
      "lighthouse = resource-summary:script:size, the number apps/web/lighthouserc.json budgets: transferred bytes, response headers included. Each script's resourceSize is checked equal to its file on disk.",
      "raw/gzip/brotli: node:zlib, gzip level 9 and brotli quality 11, of the files each page fetched.",
      "router and compat: the same variant built with SPLIT=1 (vite.config.ts codeSplitting groups, includeDependenciesRecursively false), so react-router or preact-iso, and preact/compat with the useOptimistic shim, each land in a chunk of their own.",
      "Projection: apps/web's Lighthouse bytes plus (variant - none) on /apps/slack, for every page: the routed variants load the Slack page lazily, so their delta on / and /sv is smaller by that chunk, which apps/web's main script holds. Today apps/web already ships preact/compat, so rr's delta less the compat chunk's raw bytes; after FID-899 drops compat, the full delta.",
    ],
    budget,
    variants: measured,
    split,
    deltas: Object.fromEntries(
      (["rr", "iso"] as const).map((v) => [
        v,
        Object.fromEntries(pages.map((p) => [p, delta(v, p)])),
      ]),
    ),
    web,
    projection,
  };
  mkdirSync(resolve(root, "results"), { recursive: true });
  const file = resolve(root, "results", `${date}-sizes.json`);
  writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);

  console.log("Lighthouse script bytes (uncompressed transfer):");
  console.table(
    Object.fromEntries(
      variants.map((v) => [v, Object.fromEntries(pages.map((p) => [p, bytes(measured[v], p)]))]),
    ),
  );
  console.log("Delta against none:");
  console.table(out.deltas);
  console.log("Split chunks (bytes):");
  console.table({
    "React Router": split.rr.router,
    "preact/compat + shim": split.rr.compat,
    "preact-iso": split.iso.router,
  });
  console.log("apps/web Lighthouse script bytes:");
  console.table(Object.fromEntries(webPages.map((p) => [p, bytes(web, p)])));
  console.log(`Projection against ${budget}:`);
  console.table(projection);
  console.log(`Wrote ${file}`);
} finally {
  await browser.close();
}
