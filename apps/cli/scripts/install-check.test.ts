import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fitsHost,
  type Host,
  installDifferences,
  type LsNode,
  type Shrinkwrap,
} from "./install-check.ts";

const url = (name: string, version: string) =>
  `https://registry.npmjs.org/${name}/-/${name.split("/").pop()}-${version}.tgz`;

/** A shrinkwrap shaped like the release's: one required package, its dependency and platform packages. */
const shrinkwrap: Shrinkwrap = {
  packages: {
    "": { name: "fidant", version: "1.2.3" },
    "node_modules/native": {
      version: "1.0.0",
      resolved: url("native", "1.0.0"),
      integrity: "sha512-native",
    },
    "node_modules/helper": {
      version: "2.0.0",
      resolved: url("helper", "2.0.0"),
      integrity: "sha512-helper",
    },
    "node_modules/@native/darwin-arm64": {
      version: "1.0.0",
      resolved: url("@native/darwin-arm64", "1.0.0"),
      integrity: "sha512-darwin",
      optional: true,
      os: ["darwin"],
      cpu: ["arm64"],
    },
    "node_modules/@native/linux-x64-gnu": {
      version: "1.0.0",
      resolved: url("@native/linux-x64-gnu", "1.0.0"),
      integrity: "sha512-gnu",
      optional: true,
      os: ["linux"],
      cpu: ["x64"],
      libc: ["glibc"],
    },
    "node_modules/@native/linux-x64-musl": {
      version: "1.0.0",
      resolved: url("@native/linux-x64-musl", "1.0.0"),
      integrity: "sha512-musl",
      optional: true,
      os: ["linux"],
      cpu: ["x64"],
      libc: ["musl"],
    },
  },
};

const darwin: Host = { platform: "darwin", arch: "arm64" };
const glibc: Host = { platform: "linux", arch: "x64", libc: "glibc" };
const musl: Host = { platform: "linux", arch: "x64", libc: "musl" };

const root = "/tmp/install";

/** A node as `npm ls --json --all --long` prints it for the package the shrinkwrap pins at `path`. */
function node(path: string, dependencies?: Record<string, LsNode>): LsNode {
  const { version, resolved, integrity } = shrinkwrap.packages[path] ?? {};
  return {
    name: path.slice("node_modules/".length),
    ...(version !== undefined && { version }),
    ...(resolved !== undefined && { resolved }),
    ...(integrity !== undefined && { integrity }),
    path: `${root}/${path}`,
    ...(dependencies && { dependencies }),
  };
}

/** The tree npm ls prints after npm ci on `host`, with the other platforms' packages as `{}`. */
function tree(platformPackage: string): LsNode {
  const platforms = Object.keys(shrinkwrap.packages).filter((path) => path.includes("@native/"));
  return {
    name: "fidant",
    version: "1.2.3",
    path: root,
    dependencies: {
      native: node(
        "node_modules/native",
        Object.fromEntries([
          ["helper", node("node_modules/helper")],
          ...platforms.map((path) => [
            path.slice("node_modules/".length),
            path === platformPackage ? node(path) : {},
          ]),
        ]),
      ),
    },
  };
}

const deps = (t: LsNode) => t.dependencies?.native?.dependencies as Record<string, LsNode>;

test("an install that matches the shrinkwrap has no differences", () => {
  assert.deepEqual(
    installDifferences(shrinkwrap, tree("node_modules/@native/darwin-arm64"), darwin),
    [],
  );
  assert.deepEqual(
    installDifferences(shrinkwrap, tree("node_modules/@native/linux-x64-gnu"), glibc),
    [],
  );
  assert.deepEqual(
    installDifferences(shrinkwrap, tree("node_modules/@native/linux-x64-musl"), musl),
    [],
  );
});

test("a package npm ls lists twice, as a deduped node, counts once", () => {
  const t = tree("node_modules/@native/darwin-arm64");
  // With --long, npm ls prints the stub with version, resolved and integrity, but no dependencies.
  (t.dependencies as Record<string, LsNode>).helper = node("node_modules/helper");
  assert.deepEqual(installDifferences(shrinkwrap, t, darwin), []);
});

test("a stub met before the full node does not hide what is under the full node", () => {
  const t = tree("node_modules/@native/darwin-arm64");
  // The stub comes first in the walk, under an earlier sibling; the full node, with a dependency, comes later.
  t.dependencies = {
    early: {
      name: "early",
      version: "1.0.0",
      path: `${root}/node_modules/early`,
      dependencies: {
        helper: node("node_modules/helper"),
      },
    },
    ...t.dependencies,
  };
  deps(t).helper = node("node_modules/helper", {
    nested: {
      name: "nested",
      version: "1.0.0",
      path: `${root}/node_modules/helper/node_modules/nested`,
    },
  });
  assert.deepEqual(installDifferences(shrinkwrap, t, darwin), [
    "node_modules/early@1.0.0 is installed but not in the shrinkwrap",
    "node_modules/helper/node_modules/nested@1.0.0 is installed but not in the shrinkwrap",
  ]);
});

for (const field of ["version", "resolved", "integrity"] as const) {
  test(`a package with another ${field} than the shrinkwrap pins is a difference`, () => {
    const t = tree("node_modules/@native/darwin-arm64");
    deps(t).helper = { ...node("node_modules/helper"), [field]: "other" };
    assert.deepEqual(installDifferences(shrinkwrap, t, darwin), [
      `node_modules/helper has ${field} other, not ${shrinkwrap.packages["node_modules/helper"]?.[field]} as the shrinkwrap pins`,
    ]);
  });
}

test("a package the shrinkwrap doesn't name is a difference, nested too", () => {
  const t = tree("node_modules/@native/darwin-arm64");
  deps(t).extra = { name: "extra", version: "9.9.9", path: `${root}/node_modules/extra` };
  deps(t).helper = {
    ...node("node_modules/helper"),
    dependencies: {
      nested: {
        name: "nested",
        version: "1.0.0",
        path: `${root}/node_modules/helper/node_modules/nested`,
      },
    },
  };
  assert.deepEqual(installDifferences(shrinkwrap, t, darwin), [
    "node_modules/helper/node_modules/nested@1.0.0 is installed but not in the shrinkwrap",
    "node_modules/extra@9.9.9 is installed but not in the shrinkwrap",
  ]);
});

test("a required package that isn't installed is a difference", () => {
  const t = tree("node_modules/@native/darwin-arm64");
  deps(t).helper = {};
  assert.deepEqual(installDifferences(shrinkwrap, t, darwin), [
    "node_modules/helper is required by the shrinkwrap but not installed",
  ]);
});

test("this platform's package must be installed, and no other platform's", () => {
  assert.deepEqual(installDifferences(shrinkwrap, tree("none"), darwin), [
    "node_modules/@native/darwin-arm64 fits this platform but is not installed",
  ]);
  assert.deepEqual(
    installDifferences(shrinkwrap, tree("node_modules/@native/linux-x64-gnu"), darwin),
    [
      "node_modules/@native/linux-x64-gnu is installed, though it is for another platform",
      "node_modules/@native/darwin-arm64 fits this platform but is not installed",
    ],
  );
});

test("libc picks the glibc or the musl package on Linux", () => {
  assert.deepEqual(
    installDifferences(shrinkwrap, tree("node_modules/@native/linux-x64-musl"), glibc),
    [
      "node_modules/@native/linux-x64-musl is installed, though it is for another platform",
      "node_modules/@native/linux-x64-gnu fits this platform but is not installed",
    ],
  );
  assert.deepEqual(
    installDifferences(shrinkwrap, tree("node_modules/@native/linux-x64-gnu"), musl),
    [
      "node_modules/@native/linux-x64-gnu is installed, though it is for another platform",
      "node_modules/@native/linux-x64-musl fits this platform but is not installed",
    ],
  );
});

test("platform fields follow npm's rules: negations, missing fields and libc off Linux", () => {
  assert.ok(fitsHost({}, darwin));
  assert.ok(fitsHost({ os: ["!win32"] }, darwin));
  assert.ok(!fitsHost({ os: ["!darwin"] }, darwin));
  assert.ok(fitsHost({ os: ["!win32", "darwin"] }, darwin));
  assert.ok(!fitsHost({ os: ["!win32", "linux"] }, darwin));
  assert.ok(fitsHost({ cpu: ["any"] }, darwin));
  // npm finds no libc off Linux, so a package that names one never fits there.
  assert.ok(!fitsHost({ os: ["darwin"], libc: ["glibc"] }, darwin));
  assert.ok(!fitsHost({ libc: ["!musl"] }, { platform: "linux", arch: "x64", libc: null }));
  assert.ok(fitsHost({ libc: ["!musl"] }, glibc));
});

test("a root other than the shrinkwrap's is a difference", () => {
  const t = { ...tree("node_modules/@native/darwin-arm64"), version: "1.2.4" };
  assert.deepEqual(installDifferences(shrinkwrap, t, darwin), [
    "the root is fidant@1.2.4, not fidant@1.2.3 as the shrinkwrap names",
  ]);
  const renamed = { ...tree("node_modules/@native/darwin-arm64"), name: "other" };
  assert.equal(installDifferences(shrinkwrap, renamed, darwin).length, 1);
});
