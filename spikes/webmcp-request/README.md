# WebMCP on the request page (FID-751)

Throwaway code that answers FID-751: should the Request a file page offer its form to a browser's AI
agent as [WebMCP](https://webmachinelearning.github.io/webmcp/) tools? Nothing here ships: `apps/web`
is unchanged.

The spike adds four tools to the real page, as `apps/web` builds it and `apps/server` serves it:
`add_file_field`, `add_text_field`, `add_choice_field` and `create_request`. They press the page's own
buttons and fill its own inputs, so the page's rules for a form decide. `create_request` makes no
request link. It opens step 2, picks one person or a group, and moves focus to Add link, which the
user presses.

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
- `page.ts`: starts the server and opens the page with the tools, a clipboard that stays in the page,
  no way off this machine and, in Chrome and Chromium, a debugging port on 127.0.0.1 for an agent.
- `check.ts`: the check.

There is no `package.json`, because a package adds an entry to `pnpm-lock.yaml`, which the infra deploy
reads. So `pnpm check` lints the spike, but typechecks and runs nothing here. Playwright and the Node
types come from `apps/e2e`.
