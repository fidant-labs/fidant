# Sending a file from GitHub Actions or GitLab CI

Two recipes for a job that sends a file it built with the CLI, `fidant`. The decision behind them is `docs/decisions/0063-send-from-ci.md`, and `fidant submit --help` and `fidant send --help` list every option. Numbers in brackets point to "Sources" below.

|                            | A person waits for the file                | Nobody waits for it                                                                 |
| -------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------- |
| Use                        | `fidant submit` with a request link        | `fidant send --print-links` into a file, then the job posts the link                |
| The link in CI             | Holds no key. It may show in the job's log | Holds the key. Whoever reads it first can take the file                             |
| Who else can read the file | Whoever runs the runner                    | Whoever runs the runner, the chat's provider, and everyone who can read the channel |

Use the first one whenever you can. The second can't be made as safe: a link that has to reach a person who isn't there yet has to pass through something that keeps it. The recipe keeps it out of everything that GitHub and GitLab show, but not out of the chat.

A third way needs no secret link and nobody at the screen: leave `fidant request --group --wait <minutes> --max-size <size> <folder>` running on a computer of your own that stays on, and give its request link to the jobs of the first recipe. Anyone who reads that link can send you files too. A group link takes at most 32 MiB of files from each job, or less with `--max-size`, closes after 100 submissions, and has no key fingerprint to check.

Either way, the runner counts as your computer: whoever runs it, such as GitHub or GitLab, can read the file and the keys while the job runs (`docs/how-fidant-works/what-fidant-doesnt-protect-against.md`, "The machine the CLI runs on").

## A job that a person waits for

The person makes a request link, starts the job with it, and gets the file in their browser.

1. Open https://fidant.se/request, ask for one file from one person, and copy the request link. Keep the tab open.
2. To check who sends, type an `x` in "Key fingerprint (optional)" now. The page then takes nothing until the right fingerprint is there. Without it, the page takes up to 32 MiB at once, before you have had time to look at the log.
3. Start the job with the link: on GitHub under Actions, the workflow, Run workflow, and on GitLab under Build, Pipelines, New pipeline.
4. Open the job's log while it runs. The CLI prints a line `Key fingerprint:` with 22 characters. Paste those over the `x`. When the page says "It matches", it is connected to the job whose log you read, and the file comes. If it says "It doesn't match", somebody else answered your link: don't clear the field, close the tab and start over with a new link.

### GitHub Actions

`.github/workflows/send-report.yml`, on the default branch:

```yaml
name: Send the report
on:
  workflow_dispatch:
    inputs:
      request_link:
        description: Request link from https://fidant.se/request
        required: true
        type: string

permissions:
  contents: read

jobs:
  send:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 26.15.0
      - name: Install fidant
        shell: bash
        run: |
          cd "$RUNNER_TEMP"
          curl --fail --silent --show-error --location --output fidant.tgz https://github.com/fidant-labs/homebrew-tap/releases/download/v0.28.0/fidant-0.28.0.tgz
          echo "22c6b62f09dc84f9f22fa17a716e2078e134b2282baaf52ac0c8aed15da0238a  fidant.tgz" | sha256sum --check --strict
          mkdir fidant bin
          tar --extract --gzip --file fidant.tgz --directory fidant --strip-components 1
          (cd fidant && npm ci --omit=dev --ignore-scripts)
          ln -s ../fidant/dist/fidant.mjs bin/fidant
          echo "$RUNNER_TEMP/bin" >> "$GITHUB_PATH"
      - name: Build the report
        run: ./build-report.sh
      - name: Send the report
        shell: bash
        env:
          REQUEST_LINK: ${{ inputs.request_link }}
        run: fidant submit --wait 5 -- "$REQUEST_LINK" report.pdf
```

### GitLab CI

`.gitlab-ci.yml`:

```yaml
spec:
  inputs:
    request_link:
      description: Request link from https://fidant.se/request
      default: ""
      regex: "^(https://fidant\\.se/s/[A-Za-z0-9_-]{22}#[A-Za-z0-9_-]{87})?$"
---
send-report:
  image: node:26.15.0-bookworm@sha256:b355f0cc26c413eda7a4e04be3d14a992b5aa37ee2a5d772f626f01f77c47255
  timeout: 20 minutes
  rules:
    - if: $CI_PIPELINE_SOURCE == "web"
  variables:
    REQUEST_LINK: "$[[ inputs.request_link ]]"
  script:
    - |
      tools=$(mktemp -d)
      curl --fail --silent --show-error --location --output "$tools/fidant.tgz" https://github.com/fidant-labs/homebrew-tap/releases/download/v0.28.0/fidant-0.28.0.tgz
      echo "22c6b62f09dc84f9f22fa17a716e2078e134b2282baaf52ac0c8aed15da0238a  $tools/fidant.tgz" | sha256sum --check --strict
      mkdir "$tools/fidant" "$tools/bin"
      tar --extract --gzip --file "$tools/fidant.tgz" --directory "$tools/fidant" --strip-components 1
      (cd "$tools/fidant" && npm ci --omit=dev --ignore-scripts)
      ln -s ../fidant/dist/fidant.mjs "$tools/bin/fidant"
      PATH="$tools/bin:$PATH"
    - ./build-report.sh
    - fidant submit --wait 5 -- "$REQUEST_LINK" report.pdf
```

### What to know

- **Whoever can start the job can get the file.** They can start it with a request link of their own. On GitHub that is everyone with write access to the repository [1], and on GitLab everyone with the Developer role or higher, or Maintainer for a protected branch [2]. If the file is for fewer people than that, put the job behind an environment with required reviewers (GitHub) or run it only on a protected branch (GitLab).
- **The link goes in through `env` or `variables`, never straight into the script.** GitHub puts `${{ }}` into the script before it runs, so a made-up link could run commands there [3]. On GitLab the `regex` refuses anything but a request link.
- **The fingerprint is not secret**, and neither is the request link. Anyone who reads the link while your page waits can send you a file of their own, which is what the fingerprint check in step 4 catches.
- **A secret text instead of a file:** ask for a text on the request page, and pipe it in: `printf '%s' "$VALUE" | fidant submit --wait 5 --secret -- "$REQUEST_LINK"`. The CLI never prints it.
- `--wait` is how long the CLI waits for your page, and also how long you have to paste the fingerprint. A download that has started is never cut off by it, so the job needs its own limit too, `timeout-minutes` or `timeout`.

## A job that nobody waits for

For example a nightly build. The job makes a link that holds the key, posts it to a chat channel through a webhook, and waits for someone to open it. The link works once, and only while the job runs.

**Who can take the file:** the first one who opens the link. So everyone who can read the channel can, and so can the chat's provider, which also keeps the message. Post it in a channel that only the recipient reads. If that isn't good enough for this file, use one of the ways above.

Add the webhook's address as a secret named `CHAT_WEBHOOK`: on GitHub under Settings, Secrets and variables, Actions, and on GitLab as a CI/CD variable that is masked, hidden and protected. The message is in the form that a Slack incoming webhook takes [4]. Another chat may want another field than `text`.

### GitHub Actions

`.github/workflows/nightly-report.yml`:

```yaml
name: Nightly report
on:
  schedule:
    - cron: "17 5 * * 1-5"

permissions:
  contents: read

jobs:
  send:
    runs-on: ubuntu-24.04
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 26.15.0
      - name: Install fidant
        shell: bash
        run: |
          cd "$RUNNER_TEMP"
          curl --fail --silent --show-error --location --output fidant.tgz https://github.com/fidant-labs/homebrew-tap/releases/download/v0.28.0/fidant-0.28.0.tgz
          echo "22c6b62f09dc84f9f22fa17a716e2078e134b2282baaf52ac0c8aed15da0238a  fidant.tgz" | sha256sum --check --strict
          mkdir fidant bin
          tar --extract --gzip --file fidant.tgz --directory fidant --strip-components 1
          (cd fidant && npm ci --omit=dev --ignore-scripts)
          ln -s ../fidant/dist/fidant.mjs bin/fidant
          echo "$RUNNER_TEMP/bin" >> "$GITHUB_PATH"
      - name: Build the report
        run: ./build-report.sh
      - name: Send the report
        shell: bash
        env:
          CHAT_WEBHOOK: ${{ secrets.CHAT_WEBHOOK }}
        run: |
          links=$(mktemp -p "$RUNNER_TEMP")
          cli=
          trap 'rm -f -- "$links"; [ -z "$cli" ] || kill "$cli" 2>/dev/null || true' EXIT
          env -u CHAT_WEBHOOK fidant send --print-links --wait 30 -- report.pdf > "$links" &
          cli=$!
          until [ -s "$links" ]; do
            kill -0 "$cli" 2>/dev/null || { wait "$cli"; exit 1; }
            sleep 1
          done
          node -e '
            const link = require("node:fs").readFileSync(process.argv[1], "utf8").trim();
            fetch(process.env.CHAT_WEBHOOK, {
              method: "POST",
              redirect: "error",
              signal: AbortSignal.timeout(30_000),
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ text: `The report is ready for 30 minutes. The link works once: ${link}` }),
            }).then(
              (response) => { if (!response.ok) throw 0; },
            ).catch(() => { console.error("The link could not be posted."); process.exit(1); });
          ' "$links"
          rm -- "$links"
          wait "$cli"
```

### GitLab CI

`.gitlab-ci.yml`, for a scheduled pipeline:

```yaml
nightly-report:
  image: node:26.15.0-bookworm@sha256:b355f0cc26c413eda7a4e04be3d14a992b5aa37ee2a5d772f626f01f77c47255
  timeout: 45 minutes
  rules:
    - if: $CI_PIPELINE_SOURCE == "schedule"
  script:
    - |
      tools=$(mktemp -d)
      curl --fail --silent --show-error --location --output "$tools/fidant.tgz" https://github.com/fidant-labs/homebrew-tap/releases/download/v0.28.0/fidant-0.28.0.tgz
      echo "22c6b62f09dc84f9f22fa17a716e2078e134b2282baaf52ac0c8aed15da0238a  $tools/fidant.tgz" | sha256sum --check --strict
      mkdir "$tools/fidant" "$tools/bin"
      tar --extract --gzip --file "$tools/fidant.tgz" --directory "$tools/fidant" --strip-components 1
      (cd "$tools/fidant" && npm ci --omit=dev --ignore-scripts)
      ln -s ../fidant/dist/fidant.mjs "$tools/bin/fidant"
      PATH="$tools/bin:$PATH"
    - ./build-report.sh
    - |
      links=$(mktemp)
      cli=
      trap 'rm -f -- "$links"; [ -z "$cli" ] || kill "$cli" 2>/dev/null || true' EXIT
      env -u CHAT_WEBHOOK fidant send --print-links --wait 30 -- report.pdf > "$links" &
      cli=$!
      until [ -s "$links" ]; do
        kill -0 "$cli" 2>/dev/null || { wait "$cli"; exit 1; }
        sleep 1
      done
      node -e '
        const link = require("node:fs").readFileSync(process.argv[1], "utf8").trim();
        fetch(process.env.CHAT_WEBHOOK, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(30_000),
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: `The report is ready for 30 minutes. The link works once: ${link}` }),
        }).then(
          (response) => { if (!response.ok) throw 0; },
        ).catch(() => { console.error("The link could not be posted."); process.exit(1); });
      ' "$links"
      rm -- "$links"
      wait "$cli"
```

### What to know

- **Set both limits.** `--wait 30` ends the job when nobody has opened the link after 30 minutes. A download that has started is never cut off by it, so the job's own limit is the hard one: keep it longer than `--wait` plus the time the download takes. A job without one can run for 6 hours on GitHub [5]. GitLab's default is the project's limit, 60 minutes unless changed, and it drops a job that has printed nothing for an hour [6], so keep `--wait` well below 60 there.
- **The waiting costs runner time.** GitHub rounds each job up to a whole minute [7].
- **The link never touches the script's text.** The shell only handles the file's name, so even a trace (`set -x`, or `CI_DEBUG_TRACE` on GitLab) doesn't show the link. A trace on GitLab does show every variable and secret of the job, the webhook's address included [8], so leave it off.
- **The file with the link is removed** as soon as the message is posted, and when the script fails or is cancelled. A `kill -9` can leave it: GitHub empties `$RUNNER_TEMP` before and after each job [9], and on GitLab the job's container goes away with it. On a GitLab runner that runs jobs without a container, `/tmp` stays, but the link is dead once the job is over.
- **Don't change where the link goes.** What the CLI refuses and what it can't see is below.

## What the CLI refuses, and what it can't see

In CI, `--print-links` prints only into a file, and not into the files that GitHub's `GITHUB_STEP_SUMMARY`, `GITHUB_OUTPUT`, `GITHUB_ENV`, `GITHUB_STATE` and `GITHUB_PATH` name (`docs/decisions/0102-refuse-githubs-step-files.md`). It can't see what the job does with its own file afterwards. Never do any of these with a link that holds a key:

- **Print it**, with `cat` or `echo`. The log keeps it. GitHub and GitLab hide only the secrets they know, and they don't know this one.
- **Write it to the step summary or a step output yourself.** The summary shows on the run's page, for everyone who can read the repository [10]. A line in `$GITHUB_OUTPUT` without `name=` ends up in the log, word for word [11].
- **Upload it as an artifact or keep it in a cache.** Write it outside the checked-out folder, as the recipe does, so that a wide `path:` can't take it along.
- **Put it in GitLab's `artifacts:reports:dotenv`.** It becomes a variable in later jobs, and GitLab's docs say that pipeline users can read the file [12].
- **Pass it as an argument** to another program, where other users of the runner can read it in the process list.

## When it ends

The job fails when `fidant` exits with anything but 0:

| Exit code | What happened                                                                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0         | The file arrived, and its checksum matched                                                                                                                        |
| 20        | The recipient declined it, or the group link had closed                                                                                                           |
| 21        | The transfer failed, or the request asks for something else than the job sends                                                                                    |
| 124       | Nobody took it in time, or the connection was lost after everything had gone out. Then the log says that it may have arrived, so ask before you run the job again |
| 1 or 2    | Something else, such as a file that can't be read, or an option that doesn't fit. The log says what                                                               |

## Changing the version

The recipes pin the CLI, Node, the actions and the image, so nothing changes under you. The pages on fidant.se need a CLI that isn't too old: when the job says that its version is, take the new `url` and `sha256` from [the formula](https://github.com/fidant-labs/homebrew-tap/blob/main/Formula/fidant.rb) and change both lines together.

## What was tried

On 2026-12-28 the `run` and `script` blocks above were taken out of this page and run with `bash --noprofile --norc -eo pipefail`, GitHub's shell for `shell: bash` [13], and the GitLab blocks in one shell with `set -eo pipefail`. They ran in a Linux container with Node 26.15.1 (not the image that the GitLab recipes pin), the released CLI 0.28.0 installed by the recipe, a local Fidant server (`--origin` was added for it) and a real Chromium as the recipient.

- All four delivered the file and exited 0. With an `x` in the fingerprint field the page took nothing until the right fingerprint was pasted.
- The posted link was in neither the log nor any program's arguments, also with `bash -x`, and its file was gone after the post.
- A webhook that answered 500 or didn't answer, SIGINT, SIGTERM and a file that didn't exist each ended the script with an error, with no file and no CLI left. With `--wait 1` and nobody opening the link it exited 124.
- The GitHub files passed `actionlint` 1.7.12, and the GitLab files the schema in GitLab's repository.

Nothing was run on GitHub or GitLab themselves, and nothing was posted to a real chat. So the forms for starting a job, GitLab's `inputs`, the schedules, the job limits, masking and the runner's own cancelling are taken from the documentation.

## Sources

Read on 2026-12-28. GitHub's docs are quoted from [github/docs](https://github.com/github/docs/tree/4810584fb4e8cbac9a162cda0bdcad0b35de0dea) at commit `4810584f`, its runner from [actions/runner](https://github.com/actions/runner/tree/55f52e57985ab40b2bce0e5747564787525abaae) at `55f52e57`, and GitLab's docs from [gitlab-org/gitlab](https://gitlab.com/gitlab-org/gitlab/-/tree/66ade305247709e445c036638aac204218d7382a/doc) at `66ade305`.

1. On running a workflow by hand: "Write access to the repository is required to perform these steps." https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow
2. The rows "Run, rerun, or retry CI/CD pipeline or job", for Developer, Maintainer and Owner, and the same "for a protected branch", for Maintainer and Owner. https://docs.gitlab.com/user/permissions/
3. "For inline scripts, the preferred approach to handling untrusted input is to set the value of the expression to an intermediate environment variable." https://docs.github.com/en/actions/reference/security/secure-use
4. The body is `{"text": "Hello, world."}`, and "Your webhook URL contains a secret." https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/
5. `jobs.<job_id>.timeout-minutes`: "The maximum number of minutes to let a job run before GitHub automatically cancels it. Default: 360". https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax
6. "Default is 60 minutes." and "Jobs without an output for one hour are dropped regardless of the timeout." https://docs.gitlab.com/ci/pipelines/settings/
7. "GitHub rounds the minutes and partial minutes each job uses up to the nearest whole minute." https://docs.github.com/en/billing/reference/actions-runner-pricing
8. "It also exposes all variables and secrets available to the job." https://docs.gitlab.com/ci/variables/variables_troubleshooting/
9. `RUNNER_TEMP`: "This directory is emptied at the beginning and end of each job." https://docs.github.com/en/actions/reference/workflows-and-actions/variables
10. No page says in one sentence who can read a summary. Summaries "are shown on the workflow run summary page" (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands). For a run's page, "Read access to the repository is required to perform these steps." (https://docs.github.com/en/actions/how-tos/monitor-workflows/view-workflow-run-history) and "You must be logged in to a GitHub account to view workflow run information, including for public repositories." (https://docs.github.com/en/actions/how-tos/monitor-workflows/use-workflow-run-logs). So take it that anyone with a GitHub account can read the summary of a public repository's run.
11. The runner throws `Invalid format '{line}'` for a line with neither `=` nor `<<`, and logs that text as an error (`ProcessFiles` and `EnvFileKeyValuePairs` in [`FileCommandManager.cs`](https://github.com/actions/runner/blob/55f52e57985ab40b2bce0e5747564787525abaae/src/Runner.Worker/FileCommandManager.cs), `Error` in [`ExecutionContext.cs`](https://github.com/actions/runner/blob/55f52e57985ab40b2bce0e5747564787525abaae/src/Runner.Worker/ExecutionContext.cs)). A link has neither. This was read in the code, not seen in a run.
12. "Don't include sensitive data like credentials, API keys, or tokens in dotenv files. Pipeline users can access dotenv file contents." https://docs.gitlab.com/ci/variables/dotenv_variables/
13. `--noprofile --norc -e -o pipefail {0}` in [`ScriptHandlerHelpers.cs`](https://github.com/actions/runner/blob/55f52e57985ab40b2bce0e5747564787525abaae/src/Runner.Worker/Handlers/ScriptHandlerHelpers.cs).
