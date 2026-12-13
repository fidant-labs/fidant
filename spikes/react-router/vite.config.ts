// Builds one variant per mode: `vite build --mode <variant>` bundles <variant>.html into
// dist/<variant>/index.html, so `vite preview --mode <variant>` serves it with its SPA fallback.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const root = import.meta.dirname;

export default defineConfig(({ mode }) => {
  const entry = resolve(root, `${mode}.html`);
  if (!existsSync(entry)) {
    throw new Error(`No ${mode}.html: pass --mode with a variant that has one`);
  }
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
        { find: /^react$/, replacement: "preact/compat" },
        { find: /^react-dom$/, replacement: "preact/compat" },
        { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
        { find: /^react-dom\/server$/, replacement: "preact/compat/server" },
        { find: /^react\/jsx-runtime$/, replacement: "preact/jsx-runtime" },
      ],
      // The spike and apps/web each resolve preact; one copy keeps one set of hooks.
      dedupe: ["preact"],
    },
    build: {
      outDir: resolve(root, "dist", mode),
      emptyOutDir: true,
      rolldownOptions: { input: entry },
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
    ],
  };
});
