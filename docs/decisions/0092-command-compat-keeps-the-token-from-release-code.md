# 0092: command-compat runs a release's own code without the job's token

- Status: Accepted
- Date: 2026-12-04
- Linear: FID-669
- Features: cli-release

This record amends 0076 (`0076-run-released-commands-against-pull-requests.md`), which stays Accepted. Read it with the replacements under "Replacements to 0076" below. It changes nothing in what counts as a leak (0001 and the records that amend it): no transfer, file or key is involved.

## Context

- The `command-compat` job's install step ran `npm ci --omit=dev --ignore-scripts` in a release's unpacked file, and then that release's `fidant.mjs --version`, with the step's whole environment, `GH_TOKEN` included. So the tap's code, and what npm fetched for it, ran with the run's token. The token has only `contents: read` and `attestations: read`, on public repositories, and the code runs only after the release passed its build provenance check (d), so a release gained close to nothing. Still, 0076 says the token goes to the plan and install steps without naming this.
- `fetchGet` in `apps/cli/scripts/command-compat.ts` checked that a URL is on `https://api.github.com/` and sent the token with it, but `fetch` follows redirects. Undici drops `Authorization` on a cross-origin redirect, so nothing leaked, but that rested on fetch and not on the script's own check.
- 0076 says check (b) proves the file is "the file `brew install` accepts". The formula names one version, the newest. For an older release, (b) proves only that the formula once offered that file while it named that version.
- Every pull request's run downloads each supported release from `fidant-labs/homebrew-tap` without a sign-in, which adds to the public download count that "GitHub, serving the tap and its releases" in `docs/how-fidant-works.md`, "Every path and its traces", lists.

## Options considered

| Option                                                                         | For                                                                         | Against                                                     |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Leave the token in the environment of `npm ci` and `--version`                 | No change                                                                   | The tap's code runs with a token, which 0076 doesn't say    |
| Drop `GH_TOKEN` and `GITHUB_TOKEN` from those two, keep them for `gh` (chosen) | The tap's code and npm get no token in their environment; `gh` still has it | A unit test, not the job, shows the two calls get no token  |
| Split the install step so `gh` runs in a step of its own with the token        | The workflow shows where the token goes                                     | Two steps share one loop over releases; much more to change |

## Decision

- `npm ci` and each release's `--version` run with the step's environment without `GH_TOKEN` and `GITHUB_TOKEN`. `gh attestation verify` and `gh release verify-asset` keep the inherited environment, token included. A unit test with the injected runners checks both.
- `fetchGet` fails on any redirect (`redirect: "error"`), so the token goes only to the URL it checked. A redirect from the API, such as for a renamed repository, fails the plan, which the job reports.

## Consequences

- `npm ci` and the release's `--version` get no token in their environment, so npm, and a release that only reads its own environment, never see it. The token is not out of their reach: they run as the same user as the step's shell and `node`, which hold `GH_TOKEN`, so they could read it from those processes on the Linux runner (`/proc/<pid>/environ`). The build provenance check (d) stays what keeps code CI didn't build from running at all. Moving `gh` to a step of its own, the third option, would put the token out of reach, and is not done because (d) already holds and the token can only read public repositories.
- The release files' download counts on `fidant-labs/homebrew-tap` now mostly count CI runs, one per supported release and pull request push, not installs. Nobody may read them as a count of users.

### Replacements to 0076

| Where it says                                                                                     | Read                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decision, The job: "`GH_TOKEN` is the run's own token, given only to the plan and install steps." | `GH_TOKEN` is the run's own token, given only to the plan and install steps. The plan sends it only to `https://api.github.com/` and refuses a redirect, and the install step gives it only to `gh`: `npm ci` and each release's `--version` run without `GH_TOKEN` and `GITHUB_TOKEN` (0092). |
| Decision, check (b): "This proves it is the file `brew install` accepts."                         | For the newest release, this proves it is the file `brew install` accepts. For an older one, it proves only that the formula offered this file while it named `V` (0092).                                                                                                                      |
