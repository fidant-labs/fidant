# WebMCP on the request page (FID-751)

Throwaway code that answers FID-751: should the Request a file page offer its form to a browser's AI
agent as [WebMCP](https://webmachinelearning.github.io/webmcp/) tools? Nothing here ships: `apps/web`
is unchanged.

The spike adds four tools to the real page, as `apps/web` builds it and `apps/server` serves it:
`add_file_field`, `add_text_field`, `add_choice_field` and `create_request`. They press the page's own
buttons and fill its own inputs, so the page's rules for a form decide. `create_request` makes no
request link. It opens step 2, picks one person or a group, and moves focus to Add link, which the
user presses.

The answer and the measurements: [findings.md](findings.md).

## Run the check

From the repository root, with Google Chrome installed. It needs no internet.

```sh
pnpm --filter @fidant/web build
pnpm exec tsc --noEmit -p spikes/webmcp-request
node spikes/webmcp-request/check.ts chrome
```

`chromium` and `firefox` in place of `chrome` run Playwright's own builds
(`pnpm --filter @fidant/e2e exec playwright install chromium firefox` once per machine). WebMCP is off
by default in all three. The check turns it on with `--enable-features=WebMCP` in Chrome and Chromium,
and with the preferences `dom.modelcontext.enabled` and `dom.modelcontext.testing.enabled` in Firefox.

It prints one JSON object and exits 1 unless every entry in `checks` is true. The other entries are
measurements. `pageSnapshotHoldsTheFragment` says whether a snapshot of the page, which is how an
agent reads it, holds the part of the request link after `#`. No tool returns a request link, but
that doesn't stop an agent that can read the page. The check makes a real request link, holds it only
in memory and never prints it.

## Run the agents

This costs money: each run calls `claude -p` with the Claude account signed in on this computer, and
may cost at most $1. The whole batch is 18 runs: two tasks, three ways, three times.

```sh
node spikes/webmcp-request/run.ts spikes/webmcp-request/results/<date>-runs.json
node spikes/webmcp-request/run.ts /tmp/pilot.json menu tools
```

The second line is one run. The results file is written after each run, and the same command goes on
where an interrupted batch stopped. `results/` must exist.

- The tasks are `menu`, a lunch order for a group in an empty form, and `edit`, two more fields after
  the two on the page, for one person.
- The ways are `tools`, `page` (the same page without the tools) and `link` (no browser, the text of
  `/request-template.txt` in the prompt, and a template link as the answer).
- A run succeeds when the form, read through the page's own Copy template link or from the answer, has
  exactly the fields asked for and the right choice of one person or a group. With a browser, Add
  link must also be ready and not pressed.
- The page stops every submit and counts it, which `check.ts` proves, so Add link makes no request
  link. The agent has no tool that runs code in the page or opens a URL (`run.ts` lists them in
  `FORBIDDEN`). The 12 recorded runs with a browser still had `browser_navigate` and `browser_tabs`, which can run
  code through a `javascript:` URL and so get past the guard. No run called either, and after each
  run every open tab was checked for a request link and none was found. Review found the hole, and
  the two tools were taken away afterwards.
- The agent has only the browser's tools and none of the user's settings, plugins, skills or memory.
  Each run checks that as the agent starts, and stops the batch if it isn't so or if no `init` event comes.

The raw transcripts go to a new folder in the system's temporary directory, which the command prints.
Don't commit them: they hold a session ID and local paths. Delete the folder afterwards.

## The decision rule

Fixed before any agent has run. The runs compare three ways to the same form: with the tools, by
clicking on the page without them, and by writing a template link with no browser. The first answer
that fits counts:

1. **No**, if the template link does as well as the tools on both tasks.
2. **Yes**, if all three hold:
   - the agent succeeds at least as often with the tools as with the template link and by clicking;
   - it takes fewer calls with the tools than by clicking;
   - a stable browser offers WebMCP to ordinary users, without a flag or through a confirmed current
     origin trial, with an agent that uses it.
3. **Not yet**, otherwise.

## The code

- `tools.ts`: the four tools, one function that runs in the page.
- `page.ts`: starts the server and opens the page with or without the tools and the guard that stops
  every submit, a clipboard that stays in the page, no way off this machine and, in Chrome and
  Chromium, a debugging port on 127.0.0.1 for an agent.
- `check.ts`: the check.
- `run.ts`: the agent runs and their judge.

There is no `package.json`, because a package adds an entry to `pnpm-lock.yaml`, which the infra deploy
reads. So `pnpm check` lints the spike, but typechecks and runs nothing here. Playwright and the Node
types come from `apps/e2e`.
