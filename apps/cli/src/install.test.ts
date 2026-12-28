import assert from "node:assert/strict";
import { test } from "node:test";
import { installKind, installKindOf, upgradeHow } from "./install.ts";

test("a checkout runs the .ts source", () => {
  assert.equal(installKindOf("file:///Users/anna/code/fidant/apps/cli/src/install.ts"), "checkout");
  // This test runs from the checkout too.
  assert.equal(installKind(), "checkout");
});

test("Homebrew's Cellar path, on macOS or Linux, is a brew install", () => {
  assert.equal(
    installKindOf(
      "file:///opt/homebrew/Cellar/fidant/0.1.0/libexec/lib/node_modules/fidant/dist/fidant.mjs",
    ),
    "brew",
  );
  assert.equal(
    installKindOf(
      "file:///usr/local/Cellar/fidant/0.1.0/libexec/lib/node_modules/fidant/dist/fidant.mjs",
    ),
    "brew",
  );
  assert.equal(
    installKindOf(
      "file:///home/linuxbrew/.linuxbrew/Cellar/fidant/0.1.0/libexec/lib/node_modules/fidant/dist/fidant.mjs",
    ),
    "brew",
  );
});

test("any other bundle is a release", () => {
  assert.equal(
    installKindOf("file:///usr/local/lib/node_modules/fidant/dist/fidant.mjs"),
    "release",
  );
  assert.equal(installKindOf("file:///home/anna/fidant/package/dist/fidant.mjs"), "release");
  // Another formula's Cellar is not ours.
  assert.equal(installKindOf("file:///opt/homebrew/Cellar/node/26.0.0/x/fidant.mjs"), "release");
  assert.equal(installKindOf("not a url"), "release");
});

test("each install kind names its own upgrade", () => {
  assert.equal(upgradeHow("brew"), "upgrade it with brew upgrade fidant-labs/tap/fidant");
  assert.equal(upgradeHow("checkout"), "update its checkout with git pull and pnpm install");
  assert.equal(
    upgradeHow("release"),
    "install a newer release from https://github.com/fidant-labs/homebrew-tap/releases",
  );
});
