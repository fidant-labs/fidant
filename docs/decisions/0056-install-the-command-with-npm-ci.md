# 0056: The command installs with npm ci in the unpacked tarball

- Status: Accepted
- Date: 2026-12-02
- Linear: FID-595

This record amends 0050 (`0050-command-releases-in-the-tap.md`, not `0050-command-recovers-on-a-new-attempt.md`) and 0055's mentions of `npm install -g` (`0055-installed-command-version-skew.md`), which both stay Accepted. Read them with the replacements at the end of this record.

## Context

- FID-573 put an `npm-shrinkwrap.json` in the release tarball that `pnpm --filter @fidant/cli tarball` builds (`apps/cli/scripts/tarball.ts`). It has the root, `node-datachannel@0.33.6`, `detect-libc@2.1.2` and nine optional `@node-datachannel/<platform>@0.33.6` packages, each with its `cpu`, `os` and, on Linux, `libc`, and each with its integrity hash from `pnpm-lock.yaml`.
- npm follows a shrinkwrap only as the root project's lockfile. 0050 assumed that the formula's `npm install` and a plain `npm install -g` of the tarball follow it. They don't. These were seen on 2026-12-02 with Node 26.10.0, npm 11.19.1 and Homebrew 7.0.18 on macOS arm64:
  - `npm ci --omit=dev --ignore-scripts` in the unpacked tarball installed 3 packages: `node-datachannel`, `detect-libc` and `@node-datachannel/darwin-arm64`. `dist/fidant.mjs --version` then printed `0.1.0`.
  - A flipped integrity hash in the shrinkwrap made `npm ci` fail with `EINTEGRITY`.
  - With the shrinkwrap rewritten to pin `detect-libc@2.0.4`, `npm install -g --prefix <dir> ./fidant-<version>.tgz` installed 2.1.2, and so did the same install from an `http` URL. `npm ci` in the unpacked directory installed 2.0.4. npm 11 strips `_hasShrinkwrap` from a local tarball's manifest (`@npmcli/package-json`'s `_attributes` step), so a global install resolves `node-datachannel`'s ranges against the registry. Today the newest `detect-libc` in `^2.0.4` is the pinned 2.1.2. A later release would be installed unreviewed, in the process that holds link keys and plaintext.
  - Homebrew's `std_npm_args` (`Library/Homebrew/formula.rb`, which calls `Language::Node.std_npm_install_args` in `Library/Homebrew/language/node.rb`) repacks the build directory with `npm pack` and runs `npm install --global --build-from-source --min-release-age=1 --cache=<Homebrew's npm cache> --ignore-scripts --prefix=<libexec> <pack>.tgz` (https://docs.brew.sh/Language-Specific-Formulae). That is a global install of a local tarball, so it ignores the shrinkwrap too.
  - In a copy of the unpacked tarball, `npm ci --omit=dev --ignore-scripts --min-release-age=1 --cache=<dir>` succeeded, and `--version` printed `0.1.0`.
- `node-datachannel` 0.33.6 has no `preinstall`, `install` or `postinstall` script (`npm view node-datachannel@0.33.6 scripts`) and no `binding.gyp`. Its native binary, `node_datachannel.node`, is inside the `@node-datachannel/<platform>` package that fits the machine. So `--ignore-scripts` costs nothing, `--build-from-source` has nothing to act on, and under `npm ci` the binary is pinned by content through that package's integrity hash. All nine platform packages together unpack to about 137 MB.
- `fidant --version` loads the native binary: the bundle imports `node-datachannel/polyfill` at its top. With `node_modules/@node-datachannel` removed it exits 1 with "Cannot load native addon".
- `Language::Node` in Homebrew 7.0.18 has `npm_install_security_args(ignore_scripts: true)`, which returns `--min-release-age=1`, `--cache=<Homebrew's npm cache>` and `--ignore-scripts`. `std_npm_args` is marked `@api public`; `npm_install_security_args` is not. `std_npm_args(prefix: false)` gives the local form: `--loglevel=silly`, `--build-from-source` and the same three, and it also puts the `node` formula's `npm` first on `PATH`. A formula that depends on `node` gets its `#!/usr/bin/env node` shebangs rewritten to that formula's `node`, by `rewrite_shebang detected_node_shebang, <path>` or by Homebrew's cleaner after install (`rewrite_shebangs` in `Library/Homebrew/cleaner.rb`).
- Not tried here, and left to FID-529: Homebrew's real build sandbox, whether keg relocation leaves `node_datachannel.node` loadable, and which npm the `node` formula ships. FID-529's formula (`fidant-labs/homebrew-tap` pull request #1) then passed `brew install --build-from-source`, `brew test` and `brew audit --strict --new` on macOS arm64 with Homebrew's node 26.14.0, installed only the three packages the shrinkwrap pins for that platform, and ran `fidant --version` with only `/usr/bin:/bin` on `PATH`. x64 was not tried.

## Options considered

| Option                                                                         | For                                                                                                                                                     | Against                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep `npm install -g` and accept it                                            | One familiar command, and what `std_npm_args` does.                                                                                                     | Every install takes the newest release in each range of `node-datachannel`'s tree, unreviewed, and the shrinkwrap pins nothing. The integrity hashes in it are never checked.                                  |
| Bundle `node_modules` into the tarball                                         | Nothing fetched at install. The tarball's sha256 in the formula would pin every byte.                                                                   | About 137 MB with every platform's binary, or one tarball per platform, which the formula, the release and CI each have to pick between. A bump of `node-datachannel` changes every tarball.                   |
| Publish to npm (FID-592)                                                       | `npm install -g fidant` from the registry, where npm is meant to read the shrinkwrap from the package's metadata.                                       | Everything 0050 says against it: a new account, registry and name to secure. Whether a global install from the registry follows the shrinkwrap is untested here. It also leaves the Homebrew formula as it is. |
| Unpack the tarball and run `npm ci --omit=dev --ignore-scripts` in it (chosen) | Installs exactly what the shrinkwrap pins, the binary for this platform only, and refuses a hash that differs. Works in a formula and without Homebrew. | Not the install command people expect, and not `std_npm_args`. The unpacked directory is the install, so an upgrade replaces the directory.                                                                    |

## Decision

- The only supported installs of the release tarball unpack it into a directory and run `npm ci --omit=dev --ignore-scripts` in that directory. `npm install -g` of the tarball, from a file or a URL, is not supported.
- The Homebrew formula (FID-529) doesn't use `std_npm_args`' global install. The formula merged in `fidant-labs/homebrew-tap` (its pull request #1) installs this way:

  ```ruby
  depends_on "node"

  def install
    libexec.install Dir["*"]
    cd libexec do
      system "npm", "ci", "--omit=dev", *std_npm_args(prefix: false)
    end
    bin.install_symlink libexec/"dist/fidant.mjs" => "fidant"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/fidant --version")
  end
  ```

  `std_npm_args(prefix: false)` (`@api public`) gives `npm ci` Homebrew's one-day release age, its npm cache, `--ignore-scripts`, `--loglevel=silly` and `--build-from-source`, which has nothing to act on (below), and no `--global`. The test loads the native binary, because `--version` imports `node-datachannel`.

- Without Homebrew, a person downloads the release file, checks its sha256 against the `sha256` in the tap's `Formula/fidant.rb`, and installs it in a new directory. With `v` set to the version and `<sha256>` the formula's value, this must end by printing the version:

  ```sh
  curl -fLO "https://github.com/fidant-labs/homebrew-tap/releases/download/v$v/fidant-$v.tgz" && [ "$(shasum -a 256 "fidant-$v.tgz" | cut -d ' ' -f 1)" = <sha256> ] && mkdir fidant && tar -xzf "fidant-$v.tgz" -C fidant --strip-components=1 && cd fidant && npm ci --omit=dev --ignore-scripts && ./dist/fidant.mjs --version
  ```

  It stops before unpacking when the sha256 differs, and before installing when `fidant` already exists. They then run `./dist/fidant.mjs`, or put a symlink to it on their `PATH`. An upgrade deletes the directory and runs the block again with the new version.

- `--ignore-scripts` is safe for `node-datachannel` 0.33.6, because it has no install scripts and its binary comes in the platform package. A pull request that bumps `node-datachannel` checks again that it has none and no `binding.gyp`. The nightly `--version` step catches a binary that no longer loads.
- The nightly `install` job (`.github/workflows/nightly.yml`) runs `apps/cli/scripts/install-check.ts` on `ubuntu-latest` and `macos-latest` against a fresh tarball. It runs `npm ci --omit=dev --ignore-scripts` in the unpacked tarball and compares `npm ls --json --all --long` with the shrinkwrap: every installed package at the pinned version, `resolved` URL and integrity, every required package present, and each optional platform package installed exactly when it fits the machine. It runs `dist/fidant.mjs --version`, and checks that `npm ci` refuses a shrinkwrap with a wrong hash with `EINTEGRITY`. A failure reports on the "Nightly failed" issue, as the e2e jobs do. It needs the registry, so `pnpm check` doesn't run it. FID-530's release job should run the same script on the file it uploads, before it publishes the release.

## Consequences

- Every documented install follows the shrinkwrap: `node-datachannel`, `detect-libc` and the platform package with the native binary are each pinned by version and by content.
- The tarball itself is pinned by the sha256 in the formula. The formula and the release live in one repo, so the check without Homebrew catches a damaged or swapped download, not a change to the tap (0050 says who can make one).
- Nothing pins npm. Its version decides how the shrinkwrap is read: Homebrew's `node` formula's for the formula, the person's own without Homebrew, and the one `actions/setup-node` installs with `.node-version` in the nightly job.
- `npm ci` deletes any `node_modules` in the directory before it installs, so running it again repairs an install but doesn't upgrade it. A new version is a new directory, or a new keg under Homebrew.
- The unpacked directory holds the command and its `node_modules` until it is deleted. That is a trace on the sender's computer, beside npm's cache and log, which "Every path and its traces" in `docs/how-fidant-works.md` lists.
- If `npm ci` starts to ignore the shrinkwrap, or the integrity check stops working, the nightly job fails before a release ships it, as long as FID-530 runs the check too.

### Replacements to 0050

| 0050 says                                                                                                                                                                                                         | Read instead                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Context: "one release tarball, `fidant-<version>.tgz`, that installs with `npm install -g` and needs no checkout (FID-527)"                                                                                       | "one release tarball, `fidant-<version>.tgz`, that installs with `npm ci --omit=dev --ignore-scripts` in the unpacked tarball and needs no checkout (FID-527, 0056)".                                                                                                                                |
| Decision: "The tarball ships an `npm-shrinkwrap.json` (FID-573) before the first release, so the formula's `npm install` installs only the dependency versions that `pnpm-lock.yaml` pins."                       | "The tarball ships an `npm-shrinkwrap.json` (FID-573) before the first release. Only `npm ci --omit=dev --ignore-scripts` in the unpacked tarball follows it, so the formula installs that way and not with `std_npm_args`' global install (0056)."                                                  |
| Consequences: "by what `npm install` fetches at install time: `node-datachannel`, its dependencies and the native binary it downloads, which the shrinkwrap pins by version but not, for the binary, by content"  | "by what `npm ci` fetches at install time: `node-datachannel`, its dependencies and the `@node-datachannel/<platform>` package that holds the native binary, which the shrinkwrap pins by version and by content. Nothing pins npm itself (0056)."                                                   |
| Consequences: "Without Homebrew, the command installs with `npm install -g` and the release's URL"                                                                                                                | "Without Homebrew, the command installs from the release's URL with the sha256 check, unpack and `npm ci --omit=dev --ignore-scripts` in 0056's Decision". The rest of that bullet, about the Node version, still holds. `npm install -g` of the tarball isn't supported.                            |
| Consequences: "Homebrew's `std_npm_args` may pass `--build-from-source`, which would compile `node-datachannel` instead of using its prebuilt binary. FID-529 finds out and, if so, how the formula installs it." | "The formula doesn't use `std_npm_args`' global install. `node-datachannel` 0.33.6 has no install script and no `binding.gyp`, so `--build-from-source` has nothing to act on. FID-529's formula passed `brew install`, `brew test` and `brew audit` on macOS arm64; x64 is left to FID-530 (0056)." |

### Replacements to 0055

| 0055 (`0055-installed-command-version-skew.md`) says                                                             | Read instead                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Context: "An install with `npm install -g <tarball URL>` gets no update check at all."                           | "An install that isn't Homebrew's, a tarball unpacked and installed with `npm ci` (0056), gets no update check at all."        |
| Decision: "installing a newer release from the tap for any other install, such as `npm install -g` of a tarball" | "installing a newer release from the tap for any other install, such as a tarball unpacked and installed with `npm ci` (0056)" |
| Consequences: "An `npm install -g` install hears of a newer release only through `/command.json`."               | "An install unpacked from a tarball and installed with `npm ci` (0056) hears of a newer release only through `/command.json`." |
