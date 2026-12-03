import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const SITE = "https://fidant.se";
const REPO = "https://github.com/fidant-labs/fidant";

export type Served = { path: string; status: number; language: "en" | "sv" } | { skip: string };

/** Where apps/infra/edge/site.js serves a file of apps/web/dist, given its path in dist. */
export function servedAt(file: string): Served {
  if (file === "index.html") {
    return { skip: "the shell the pages are built from; site.js sends no path to it" };
  }
  if (file === "index.receive.en.html" || file === "index.receive.sv.html") {
    return { path: "/r/x", status: 200, language: file === "index.receive.sv.html" ? "sv" : "en" };
  }
  if (file === "pages/404.html" || file === "pages/sv/404.html") {
    return { path: file.slice("pages".length), status: 404, language: "en" };
  }
  const page = file.match(/^pages\/(?:(.+)\/)?index\.html$/);
  if (page) {
    return { path: `/${page[1] ?? ""}`, status: 200, language: "en" };
  }
  const name = file.slice(file.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || name.slice(dot).toLowerCase() === ".html") {
    return {
      skip: "site.js sends no path to a file that ends in .html or has no extension, apart from the pages, the receive pages and the 404 pages",
    };
  }
  return {
    path: `/${file.split("/").map(encodeURIComponent).join("/")}`,
    status: 200,
    language: "en",
  };
}

function run(command: string, args: string[], cwd?: string): string {
  return execFileSync(command, args, { cwd, encoding: "utf8" }).trim();
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main(): Promise<void> {
  const root = run("git", ["rev-parse", "--show-toplevel"]);
  const released = run("git", ["ls-remote", REPO, "refs/heads/production"])
    .split("\n")
    .find((line) => line.endsWith("\trefs/heads/production"))
    ?.split("\t")[0];
  if (!released) {
    fail(`could not read the production branch's commit from ${REPO}`);
  }
  const head = run("git", ["rev-parse", "HEAD"]);
  if (head !== released) {
    fail(
      `fidant.se runs the production branch, at ${released}, and this checkout is at ${head}. Run git checkout ${released}, then this again.`,
    );
  }
  if (run("git", ["status", "--porcelain", "--untracked-files=no"]) !== "") {
    fail("tracked files have changes, so the build would not be the commit's. Undo them first.");
  }

  execFileSync("pnpm", ["install", "--frozen-lockfile"], { cwd: root, stdio: "inherit" });
  execFileSync("pnpm", ["--filter", "@fidant/web", "build"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, SIGNALS_FILE: "signals.json" },
  });
  console.log(
    `\nbuilt ${released} with Node ${run("node", ["--version"], root)} and pnpm ${run("pnpm", ["--version"], root)}`,
  );

  const dist = join(root, "apps/web/dist");
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dist, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
  const results = await Promise.all(
    files.map(async (file) => {
      const served = servedAt(file);
      if ("skip" in served) {
        return `skipped ${file}: ${served.skip}`;
      }
      const where = `${served.path} (${file})`;
      try {
        const response = await fetch(`${SITE}${served.path}`, {
          redirect: "manual",
          headers: { "accept-language": served.language },
        });
        const same = Buffer.from(await response.arrayBuffer()).equals(
          readFileSync(join(dist, file)),
        );
        if (same && response.status === served.status) {
          return "same";
        }
        const status =
          response.status === served.status
            ? `status ${response.status}`
            : `status ${response.status}, expected ${served.status}`;
        return `different ${where}: ${status}, ${same ? "same body" : "body differs"}`;
      } catch (error) {
        return `different ${where}: ${error instanceof Error ? error.message : error}`;
      }
    }),
  );

  const count = (kind: string) => results.filter((line) => line.startsWith(kind)).length;
  for (const line of results.filter((line) => line !== "same")) {
    console.log(line);
  }
  console.log(
    `same ${count("same")}, different ${count("different")}, skipped ${count("skipped")}`,
  );
  if (count("different") > 0) {
    fail(
      `A release of ${released} may still be uploading: the newest release.yml run for it invalidates the CDN's copies when it ends, so check that it has ended, then run this again.`,
    );
  }
}

if (import.meta.main) {
  await main();
}
