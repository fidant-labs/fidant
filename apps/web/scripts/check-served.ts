import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const SITE = "https://fidant.se";
const REPO = "https://github.com/fidant-labs/fidant";

const LINK_ID = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");

type Served = { path: string; status: number; language: "en" | "sv" } | { skip: string };

/** Where apps/infra/edge/site.js serves a file of apps/web/dist, given its path in dist. */
export function servedAt(file: string): Served {
  if (file === "index.html") {
    return { skip: "the shell the pages are built from; site.js sends no path to it" };
  }
  // A receive link's page under /r/, a request link's under /s/.
  const link = file.match(/^index\.(receive|submit)\.(en|sv)\.html$/);
  if (link) {
    return {
      path: `/${link[1] === "receive" ? "r" : "s"}/${LINK_ID}`,
      status: 200,
      language: link[2] as "en" | "sv",
    };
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
      skip: "site.js sends no path to a file that ends in .html or has no extension, apart from the pages, the link pages and the 404 pages",
    };
  }
  return {
    path: `/${file.split("/").map(encodeURIComponent).join("/")}`,
    status: 200,
    language: "en",
  };
}

/** The release's web job sets only SIGNALS_FILE, so the variables Vite and the app's Vite config read besides it are dropped. */
export function buildEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith("VITE_")),
  );
  return {
    ...kept,
    SIGNALS_FILE: "signals.json",
    RELAYS_FILE: undefined,
    FIDANT_E2E_SLACK_KEY: undefined,
    NODE_ENV: undefined,
  };
}

export function verdict(
  expected: { status: number },
  got: { status: number; body: Buffer },
  built: Buffer,
): string {
  const same = got.body.equals(built);
  if (same && got.status === expected.status) {
    return "same";
  }
  const status =
    got.status === expected.status
      ? `status ${got.status}`
      : `status ${got.status}, expected ${expected.status}`;
  return `different: ${status}, ${same ? "same body" : "body differs"}`;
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
  let listed = "";
  try {
    listed = run("git", ["ls-remote", REPO, "refs/heads/production"]);
  } catch (error) {
    fail(`could not reach ${REPO}: ${error instanceof Error ? error.message : error}`);
  }
  const released = listed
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

  const envFiles = readdirSync(join(root, "apps/web")).filter((name) => name.startsWith(".env"));
  if (envFiles.length > 0) {
    fail(
      `apps/web holds ${envFiles.join(", ")}, which Vite would read, so the build would not be the release's. Move it away first.`,
    );
  }

  execFileSync("pnpm", ["install", "--frozen-lockfile"], { cwd: root, stdio: "inherit" });
  execFileSync("pnpm", ["--filter", "@fidant/web", "build"], {
    cwd: root,
    stdio: "inherit",
    env: buildEnv(process.env),
  });
  console.log(
    `\nbuilt ${released} with Node ${process.version} and pnpm ${run("pnpm", ["--version"], root)}`,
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
        const line = verdict(
          served,
          { status: response.status, body: Buffer.from(await response.arrayBuffer()) },
          readFileSync(join(dist, file)),
        );
        return line === "same" ? line : `different ${where}${line.slice("different".length)}`;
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
      `${count("different")} files from fidant.se differ from a build of ${released} (listed above). Rule out two causes first: a release of it still uploading (the newest release.yml run for it invalidates the CDN's copies when it ends, so check that it has ended, then run this again), and a build with another Node or pnpm than that run's log shows. A difference that stays after both is real: report it privately as SECURITY.md in this checkout says, not through fidant.se.`,
    );
  }
  console.log(
    `fidant.se served this build of ${released} at all ${count("same")} addresses checked`,
  );
}

if (import.meta.main) {
  await main();
}
