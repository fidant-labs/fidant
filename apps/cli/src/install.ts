// How this copy of the CLI was installed, so that its texts name the upgrade that works
// for it. It reads the URL of its own module: in a checkout that is this .ts file, which Node
// runs directly; in the release tarball, which esbuild bundles as ESM, it is the bundle's own
// .mjs. Node resolves the main module's symlinks, so a Homebrew install shows its Cellar path,
// not /opt/homebrew/bin/fidant. A wrong guess only changes the hint.

/** How the CLI was installed. */
export type InstallKind = "checkout" | "brew" | "release";

/** The install kind for a module URL: see the comment at the top. */
export function installKindOf(url: string): InstallKind {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return "release";
  }
  if (path.endsWith(".ts")) {
    return "checkout";
  }
  if (path.includes("/Cellar/fidant/")) {
    return "brew";
  }
  return "release";
}

/** How this copy of the CLI was installed. */
export function installKind(): InstallKind {
  return installKindOf(import.meta.url);
}

/** How to upgrade a CLI installed this way, as the end of a sentence. */
export function upgradeHow(kind: InstallKind): string {
  switch (kind) {
    case "brew":
      return "upgrade it with brew upgrade fidant-labs/tap/fidant";
    case "checkout":
      return "update its checkout with git pull and pnpm install";
    case "release":
      return "install a newer release from https://github.com/fidant-labs/homebrew-tap/releases";
  }
}
