// Builds one variant per mode: `vite build --mode <variant>` bundles <variant>.html into
// dist/<variant>/index.html, so `vite preview --mode <variant>` serves it with its SPA fallback.
// With SPLIT=1 (measure.ts only) it builds into dist/<variant>-split/ with the router and compat in
// chunks of their own, so their size can be read off the files.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createServer, defineConfig, type Plugin } from "vite";

const root = import.meta.dirname;

export default defineConfig(({ mode }) => {
  const entry = resolve(root, `${mode}.html`);
  if (!existsSync(entry)) {
    throw new Error(`No ${mode}.html: pass --mode with a variant that has one`);
  }
  const split = process.env.SPLIT === "1";
  return {
    root,
    publicDir: false,
    // apps/web's vite.config.ts defines these; the imported pages read them.
    define: {
      __SIGNALING_URL__: JSON.stringify("/signal"),
      __SLACK_TARGET_KEYS__: JSON.stringify([]),
    },
    resolve: {
      alias: [
        // React Router 8 imports useOptimistic, which compat lacks (src/rr/react.js).
        {
          find: /^react$/,
          replacement: mode === "rr" ? resolve(root, "src/rr/react.js") : "preact/compat",
        },
        { find: /^react-dom$/, replacement: "preact/compat" },
        { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
        { find: /^react-dom\/server$/, replacement: "preact/compat/server" },
        { find: /^react\/jsx-runtime$/, replacement: "preact/jsx-runtime" },
      ],
      // The spike and apps/web each resolve preact; one copy keeps one set of hooks.
      dedupe: ["preact"],
    },
    // So the prerender's React Router gets the aliases above, not Node's `react`.
    ssr: { noExternal: ["react-router"] },
    build: {
      outDir: resolve(root, "dist", split ? `${mode}-split` : mode),
      emptyOutDir: true,
      rolldownOptions: {
        input: entry,
        ...(split && {
          output: {
            codeSplitting: {
              // Only the matched modules: by default a group also takes everything they import, preact too.
              includeDependenciesRecursively: false,
              groups: [
                { name: "router", test: /node_modules[\\/](react-router|preact-iso)[\\/]/ },
                {
                  name: "compat",
                  test: /[\\/]preact[\\/]compat[\\/]|[\\/]src[\\/]rr[\\/]react\.js$/,
                },
              ],
            },
          },
        }),
      },
    },
    plugins: [
      {
        name: "index-html",
        enforce: "post",
        generateBundle(_options, bundle) {
          const page = bundle[`${mode}.html`];
          if (page) {
            page.fileName = "index.html";
          }
        },
      },
      ...(mode === "rr" ? [rrLink()] : []),
      ...(mode === "rr" || mode === "iso" ? [prerender(mode)] : []),
    ],
  };
});

/** Swaps apps/web's Link for the React Router variant's own. */
function rrLink(): Plugin {
  const webLink = resolve(root, "../../apps/web/src/components/Link.tsx");
  return {
    name: "rr-link",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!source.endsWith("/Link.tsx")) {
        return null;
      }
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved?.id === webLink ? resolve(root, "src/rr/Link.tsx") : null;
    },
  };
}

/** Prerenders / and /apps/slack with the variant's src/<mode>/prerender.tsx. */
function prerender(mode: string): Plugin {
  return {
    name: "prerender",
    apply: "build",
    enforce: "post",
    async generateBundle(_options, bundle) {
      const index = Object.values(bundle).find((file) => file.fileName === "index.html");
      if (index?.type !== "asset" || typeof index.source !== "string") {
        throw new Error("prerender: expected index.html in the bundle");
      }
      const shell = index.source;
      const server = await createServer({
        root,
        mode,
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: "custom",
        logLevel: "warn",
      });
      try {
        const { renderPage } = (await server.ssrLoadModule(
          `/src/${mode}/prerender.tsx`,
        )) as typeof import("./src/rr/prerender.tsx");
        const page = async (path: string) => {
          const markup = await renderPage(path);
          const html = shell.replace(
            '<div id="app"></div>',
            `<div id="app" data-path="${path}">${markup}</div>`,
          );
          if (html === shell) {
            throw new Error("prerender: no empty #app in the shell");
          }
          return html;
        };
        index.source = await page("/");
        this.emitFile({
          type: "asset",
          // `vite preview` serves /apps/slack from apps/slack.html, not apps/slack/index.html.
          fileName: "apps/slack.html",
          source: await page("/apps/slack"),
        });
      } finally {
        await server.close();
      }
    },
  };
}
