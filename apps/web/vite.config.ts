import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cliFile } from "@fidant/transfer/cli-floor";
import tailwindcss from "@tailwindcss/vite";
import { createServer, defineConfig } from "vite";
import { writeGeist } from "./scripts/geist.ts";
import { pageScripts } from "./scripts/script-budgets.ts";
import {
  agentSection,
  TEMPLATE_DOC,
  TEMPLATE_SCHEMA,
  TEMPLATE_SCHEMA_FILE,
  templateDoc,
} from "./src/agent-files.ts";
import { LANGUAGE_NAMES, localizedPath, pathLanguage, SWEDISH_PATHS } from "./src/i18n/language.ts";
import { MESSAGES, pageHeadPreview, pageHtml } from "./src/i18n/preview.ts";
import { buildSignals } from "./src/lib/signaling-list.ts";
import { E2E_TARGET_KEY, trustedKeys } from "./src/lib/slack-keys.ts";
import {
  llmsTxt,
  pageUrl,
  sitemap,
  siteParts,
  technicalParts,
  UNLISTED,
  usesTechnicalText,
} from "./src/site-files.ts";

const signalsFile = process.env.SIGNALS_FILE;

function readSignals(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    throw new Error("The signaling list could not be read.");
  }
}

const signals = buildSignals(signalsFile ? readSignals(signalsFile) : undefined);

// The CLI reads /cli.json to learn the oldest version these pages still work with.
const cliJson = cliFile(
  JSON.parse(readFileSync(new URL("../cli/package.json", import.meta.url), "utf8")).version,
);

const latinGeist = /^assets\/geist-latin-[\w-]+\.woff2$/;
const LANGS = ["en", "sv"] as const;

let root = "";

export default defineConfig({
  define: {
    __SIGNALING_URL__: JSON.stringify(signals.url),
    __SLACK_TARGET_KEYS__: JSON.stringify(trustedKeys(process.env)),
  },
  plugins: [
    {
      name: "geist-subset",
      apply: (config) => !config.server?.middlewareMode,
      async buildStart() {
        await writeGeist(join(import.meta.dirname, "generated"));
      },
    },
    tailwindcss(),
    {
      name: "no-test-key",
      apply: "build",
      generateBundle(_options, bundle) {
        const e2e = process.env.FIDANT_E2E_SLACK_KEY === "1";
        for (const file of Object.values(bundle)) {
          if (!e2e && file.type === "chunk" && file.code.includes(E2E_TARGET_KEY)) {
            throw new Error(`no-test-key: ${file.fileName} trusts the e2e test key`);
          }
        }
      },
    },
    {
      name: "pages",
      apply: "build",
      enforce: "post",
      configResolved(config) {
        root = config.root;
      },
      async generateBundle(_options, bundle) {
        const index = bundle["index.html"];
        if (index?.type !== "asset" || typeof index.source !== "string") {
          throw new Error("pages: expected index.html in the bundle");
        }
        const shell = index.source;
        /** The script files of these modules and of what they import, apart from those the shell loads. */
        const preload = (...modules: string[]): string[] => {
          const files = new Set<string>();
          const add = (file: string) => {
            if (!files.has(file) && !shell.includes(`/${file}"`)) {
              files.add(file);
              const chunk = bundle[file];
              for (const next of chunk?.type === "chunk" ? chunk.imports : []) {
                add(next);
              }
            }
          };
          for (const module of modules) {
            const chunk = Object.values(bundle).find(
              (c) => c.type === "chunk" && c.facadeModuleId === join(root, "src", module),
            );
            if (!chunk) {
              throw new Error(`pages: no chunk of its own for src/${module}`);
            }
            add(chunk.fileName);
          }
          return [...files].map((file) => `/${file}`);
        };
        const emit = (fileName: string, source: string) =>
          this.emitFile({ type: "asset", fileName, source });
        const prepaint = this.emitFile({
          type: "asset",
          name: "prepaint.js",
          source: readFileSync(join(root, "src/prepaint.js"), "utf8"),
        });
        const src = `/${this.getFileName(prepaint)}`;
        // A short-lived dev server loads the app's .tsx modules with this config, aliases included.
        const server = await createServer({
          root,
          server: { middlewareMode: true, hmr: false, ws: false },
          appType: "custom",
          logLevel: "warn",
        });
        try {
          const { NOT_FOUND, PAGES, renderPage } = (await server.ssrLoadModule(
            "/src/prerender.tsx",
          )) as typeof import("./src/prerender.tsx");
          for (const path of Object.keys(SWEDISH_PATHS)) {
            if (!PAGES.includes(path)) {
              throw new Error(`pages: SWEDISH_PATHS names ${path}, which PAGES lacks`);
            }
          }
          const sections = [];
          for (const lang of LANGS) {
            const pages: { title: string; description: string; url: string }[] = [];
            for (const path of PAGES) {
              const page = await renderPage(path, lang);
              const local = localizedPath(path, lang);
              if (lang === "sv" && pathLanguage(local) !== "sv") {
                throw new Error(`pages: ${path} has no Swedish address in SWEDISH_PATHS`);
              }
              const sv = lang === "en" ? localizedPath(path, "sv") : undefined;
              // The modules App's loadRoute loads for this path, and the page's language.
              const route = path.startsWith("/send")
                ? ["pages/send/SendPage.tsx"]
                : path.startsWith("/how")
                  ? ["pages/how/HowPage.tsx"]
                  : path === "/request"
                    ? ["pages/request/RequestPage.tsx"]
                    : [];
              const text = [
                `i18n/site-${lang}.ts`,
                ...siteParts(path).map((part) => `i18n/site-${part}-${lang}.ts`),
                ...(usesTechnicalText(path)
                  ? [
                      `i18n/${lang}.ts`,
                      ...technicalParts(path).map((part) => `i18n/${part}-${lang}.ts`),
                    ]
                  : []),
              ];
              const routeFiles = preload(...route);
              const unlisted = UNLISTED.includes(path);
              emit(
                `pages${local === "/" ? "" : local}/index.html`,
                pageHtml(shell, {
                  lang,
                  ...page,
                  ...pageHeadPreview(path, lang, page.markup),
                  path,
                  noindex: unlisted,
                  script: { src, sv },
                  preload: routeFiles,
                  languagePreload: preload(...text).filter((f) => !routeFiles.includes(f)),
                }),
              );
              const url = pageUrl(path, lang);
              if (!unlisted && !pages.some((listed) => listed.url === url)) {
                pages.push({ title: page.title, description: page.description, url });
              }
            }
            sections.push({ heading: LANGUAGE_NAMES[lang], pages });
            const missing = await renderPage(NOT_FOUND, lang);
            emit(
              lang === "en" ? "pages/404.html" : "pages/sv/404.html",
              pageHtml(shell, {
                lang,
                ...missing,
                image: "preview.png",
                script: { src },
                preload: preload(`i18n/site-${lang}.ts`),
              }),
            );
            const t = MESSAGES[lang];
            emit(
              `index.receive.${lang}.html`,
              pageHtml(shell, {
                lang,
                title: t.tabTitles.receive,
                description: t.preview.receiveDescription,
                ogTitle: t.preview.receiveTitle,
                image: "preview-receive.png",
                preload: preload("pages/receive/ReceivePage.tsx"),
              }),
            );
            // A request link's page, /s/<link ID>: its own page (decision 0137).
            emit(
              `index.submit.${lang}.html`,
              pageHtml(shell, {
                lang,
                title: t.tabTitles.submit,
                description: t.preview.submitDescription,
                ogTitle: t.preview.submitTitle,
                image: "preview.png",
                preload: preload("pages/submit/SubmitPage.tsx"),
              }),
            );
          }
          emit("sitemap.xml", sitemap(sections.flatMap((s) => s.pages.map((p) => p.url))));
          emit("llms.txt", llmsTxt(MESSAGES.en.footer.tagline, sections, agentSection()));
          emit(TEMPLATE_DOC, templateDoc());
          emit(TEMPLATE_SCHEMA_FILE, `${JSON.stringify(TEMPLATE_SCHEMA, null, 2)}\n`);
          // The CLI reads it to open its WebSocket where these pages open theirs.
          if (signals.file !== undefined) {
            emit("signals.json", signals.file);
          }
          emit("cli.json", cliJson);
        } finally {
          await server.close();
        }
      },
    },
    {
      name: "script-budgets",
      apply: "build",
      // Not generateBundle: Vite's own plugins still rewrite chunks after a user plugin's generateBundle.
      writeBundle(_options, bundle) {
        // The release and e2e builds add bytes that the build Lighthouse measures doesn't have.
        if (signalsFile || process.env.FIDANT_E2E_SLACK_KEY === "1") {
          return;
        }
        const rc = JSON.parse(readFileSync(join(import.meta.dirname, "lighthouserc.json"), "utf8"));
        const files = new Map(
          Object.values(bundle).map((f) => [f.fileName, f.type === "chunk" ? f.code : f.source]),
        );
        const over = pageScripts(rc, files).filter((page) => page.bytes > page.budget);
        if (over.length > 0) {
          const pages = over.map((p) => `${p.path} loads ${p.bytes} bytes, over ${p.budget}`);
          throw new Error(`script-budgets: ${pages.join("; ")} (apps/web/lighthouserc.json)`);
        }
      },
    },
    {
      name: "preload-geist",
      apply: "build",
      transformIndexHtml(_html, ctx) {
        const fonts = Object.keys(ctx.bundle ?? {}).filter((key) => latinGeist.test(key));
        if (fonts.length !== 1) {
          throw new Error(
            `preload-geist: expected one bundle file matching ${latinGeist}, found ${fonts.length}`,
          );
        }
        return [
          {
            tag: "link",
            attrs: {
              rel: "preload",
              as: "font",
              type: "font/woff2",
              // Without crossorigin the preload misses the CSS font fetch and downloads twice.
              crossorigin: true,
              href: `/${fonts[0]}`,
            },
            injectTo: "head-prepend",
          },
        ];
      },
    },
  ],
});
