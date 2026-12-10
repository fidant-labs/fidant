# WebMCP spike findings (FID-751)

- Date: 2026-12-10
- Linear: FID-751
- Code and how to run it: `README.md` in this directory
- Raw results: `results/2026-12-10-check.json` (no agent) and `results/2026-12-10-runs.json` (18 agent runs)

## Answer

**No.** Don't build WebMCP tools into the request page.

The tools work. They beat clicking on `menu` and, on `edit`, they were right more often. But a template link (`/request#t=…`, decision 0119) did as well: both ways gave the right form in 6 of 6 runs. The link already ships and works in every browser, while WebMCP is off by default in every browser tested. The rule in `README.md`, fixed before the runs, says no in that case. Nothing follows, so no issue is filed.

Look again when both of these are true:

- a stable browser has WebMCP on for everyone, with no flag and no origin trial;
- an agent that people have in that browser, such as Gemini in Chrome, uses the tools of a page.

Even then, the tools must do something a template link can't. The candidate is changing a form the user has already begun, without the user passing it to the agent (see "The template link").

## How it was measured

One MacBook on macOS 26, with Chrome 158. The page was the real one, built from `apps/web` and served by `apps/server`, and the tools were injected into it. The agent was Claude Code 2.1.332 (`claude -p`, Claude Sonnet 5.5) with the browser tools of Playwright 1.65.2's MCP server. Two tasks, three ways, three runs each:

- `menu`: four fields for a group, in an empty form, with 5 and 3 options.
- `edit`: two more fields after the two on the page, for one person.
- `tools`: the page with the WebMCP tools. The agent could also click.
- `page`: the same page without them.
- `link`: no browser. The prompt held the text of `/request-template.txt` and, for `edit`, the form so far as a template link. The answer was a template link.

The prompts never mentioned WebMCP. Limits of this:

- Three runs show only large differences.
- Claude with Playwright stands in for an agent built into a browser. It isn't Gemini in Chrome, and one model was tested.
- The agent had no tool that runs JavaScript in the page, which some agents have. One gap: in the 12 recorded runs with a browser it still had `browser_navigate` and `browser_tabs`, which can run code through a `javascript:` URL and so get past the guard that stops Add link. No run called either, and after each of them every open tab was checked for a request link and none was found. Review found the hole afterwards, and `run.ts` no longer gives the agent the two tools, so a new batch would differ from the recorded one.
- Two pilot runs came first and aren't counted. Their prompt said "Stop when the form is ready", and the agent without tools stopped with step 1 filled in. The wording was changed to "Go on until only Add link is left to press, then stop", for both ways that use the page. The tools, their descriptions and the decision rule stayed as they were.

## Does the agent find and use the tools?

Yes, in all 6 runs, without being told about them. Medians of three runs:

| Task   | Way     | Right and ready | Calls | Seconds |  Cost |
| ------ | ------- | --------------: | ----: | ------: | ----: |
| `menu` | `tools` |          3 of 3 |     9 |      19 | $0.07 |
| `menu` | `page`  |          3 of 3 |    32 |      39 | $0.15 |
| `menu` | `link`  |          3 of 3 |     0 |       7 | $0.01 |
| `edit` | `tools` |          3 of 3 |    13 |      20 | $0.06 |
| `edit` | `page`  |          1 of 3 |    11 |      18 | $0.06 |
| `edit` | `link`  |          3 of 3 |     0 |       5 | $0.01 |

The 18 runs cost $1.09. No agent pressed Add link in any run.

On `menu`, the tools cut the calls to less than a third. On `edit` the tools took two more calls than clicking at the median (13 against 11), but were right in 3 of 3 runs against 1 of 3.

## Where it fails

- **The tools arrive late.** Playwright's server offers them to the agent only after the first look at the page. In 5 of 6 `tools` runs the agent clicked after that first look and before it first used one of our tools, and in two of the three `edit` runs it clicked through both fields and used only `create_request`. This comes from the agent's side, and another agent may do better.
- **Without tools, the agent stops a step early.** Both `page` failures had the right fields, but the agent never pressed Continue. It reported that the page has no Add link button, which is true until step 2 opens. `create_request` opens step 2, so no `tools` run had this problem.
- **Small errors.** One `tools` run first called a tool by a name without its prefix, and recovered. No tool refused an agent's input.

## The template link

It was the fastest and cheapest way, and needs no support from the browser. Two things count against it:

- It leaves the user three steps: open the link, Continue, Add link. The tools leave one: Add link.
- For `edit`, the runs gave the agent the form so far as a link. A real user has to press Copy template link and paste it, and gets a new page instead of the one they had open. So the 3 of 3 there flatters the link.

The `link` agent was also given the format. A real one has to read `/request-template.txt` first, which `/llms.txt` points to.

## Which browsers have it

Measured here with `check.ts`, which passes in all three:

| Browser                            | By default | How to turn it on                                                 | Where                    |
| ---------------------------------- | ---------- | ----------------------------------------------------------------- | ------------------------ |
| Chrome 158.0.8127.108              | off        | `--enable-features=WebMCP`                                        | `document.modelContext`  |
| Chromium 159.0.8154.6 (Playwright) | off        | the same                                                          | `document.modelContext`  |
| Firefox 159.0 (Playwright)         | off        | `dom.modelcontext.enabled` and `dom.modelcontext.testing.enabled` | `navigator.modelContext` |

The issue names `navigator.modelContext`. Chrome 158 doesn't have it.

What the vendors say, read on 2026-12-10:

- **Chrome:** an origin trial, [approved for versions 149 to 156](https://groups.google.com/a/chromium.org/g/blink-dev/c/gmYffo5WOE8). On 2026-09-29 the team [asked to extend it to 162](https://groups.google.com/a/chromium.org/g/blink-dev/c/lkdLdy5VPoA/m/i7z0TIoUCQAJ). One API owner agreed on a condition. We couldn't confirm that the extension was approved, nor find a date for shipping without a trial.
- **Edge:** an [origin trial in Edge 150](https://github.com/webmachinelearning/webmcp/blob/main/implementation-status.md), says the group that writes the specification.
- **Safari:** WebKit is [opposed](https://github.com/WebKit/standards-positions/issues/670), since June 2026. It wants HTML and ARIA to serve agents instead, and finds consent and security unaddressed.
- **Firefox:** Mozilla is [neutral](https://github.com/mozilla/standards-positions/issues/1412). One of its engineers proposed on 2026-12-04 to move to positive.
- **Gemini in Chrome:** Google wrote in May 2026 that it ["will soon support WebMCP APIs"](https://developer.chrome.com/blog/chrome-at-io26). We found no page that says it does now.

The [specification](https://webmachinelearning.github.io/webmcp/) is a community group draft (8 December 2026), not a W3C standard. We found no way in it for a page to ask the user for consent. `consequentialHint` is only a hint to the agent.

## What the tools must never do

If the question comes back, tools on the request page must never:

- return, copy or describe a request link, its link ID, its fragment or the page's address;
- press Add link, Copy or Share;
- return what a sender answered, a file's name or its content, or press Download or Receive (the click that accepts a larger answer and pins that sender's key, decision 0121);
- answer a safety number or fingerprint check;
- be registered on the send, receive or submit pages, or be offered to other origins with `exposedTo`.

The spike's tools keep the first two: `check.ts` makes a request link and finds it in no tool's output, every tool refuses once the form has a link, and `create_request` leaves Add link to the user. They return nothing from senders. One gap: they are registered as the page loads and stay while the tab moves on within the site, so a real version has to remove them when the request page is left.

**These rules bind our tools, not the agent.** An agent that can read the page gets the fragment from the page itself: once a request link exists, a snapshot of the page holds it (`pageSnapshotHoldsTheFragment` in all three browsers). It can also press Add link, because the page can't tell an agent's click from the user's. The spike stops every submit, so that no agent makes a link. In the recorded runs that rested on the guard and on the check of every tab afterwards (see "How it was measured").

A request link's fragment holds only the page's public key, and the private key can't be exported (`packages/transfer/src/request.ts`), so reading it opens no file. But whoever has the link can answer the request. A link from the send page holds a real secret, and an agent that can read that page can read it. WebMCP changes none of this, for better or worse.
