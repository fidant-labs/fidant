# 0072: The apps pages

- Status: Accepted
- Date: 2026-12-03
- Linear: FID-655
- Features: chat

This record amends 0032 (`0032-slack-and-mattermost-commands.md`): read its "The commands", "The install", its Consequences and step 5 of its Runbook with the replacements under "Replacements to 0032" below, from FID-655's merge. It changes nothing in what counts as a leak and nothing in the security model: the same pages, with the same text and headers, move to new addresses.

## Context

- Besides fidant.se in a browser, a person can use Fidant from Slack, through the Slack app's commands (0032), and from a terminal, through the `fidant` command (0041). Each had its own page, `/slack` and `/cli`, and its own link in the footer.
- More ways to use Fidant may come. A footer link for each doesn't scale, and the two pages had no common place.
- FID-655 adds a page, `/apps` (`/sv/appar`), that lists both, and moves both pages under it. The footer gets one link, "Apps" ("Appar"), in place of "The fidant command" and "Slack".
- Links to the old addresses are out there: in Slack messages, in replies from the Slack app's install, in search engines and in people's bookmarks.

## Options considered

### What happens at the old addresses

| Option                                         | For                                                                                            | Against                                                                                                                                        |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Let them answer 404                            | Nothing more to keep                                                                           | Breaks every link out there, the Slack install's result pages included, for the minutes the release takes and longer                           |
| A 301 per old address, for good (chosen)       | Old links keep working. Uses the redirects the site already has for `/technical` and `/secret` | 8 more entries in the edge function, which is near its size limit                                                                              |
| A prefix rule for `/slack/*` and `/sv/slack/*` | Fewer bytes in the edge function                                                               | `/slack/oauth` and `/slack/command` are on the signaling container, not the pages, and a prefix rule is one more thing to keep apart from them |

### How the change ships

| Option                                                              | For                                                  | Against                                                                                           |
| ------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Two pull requests: new pages and redirects first, then the server   | No moment where the install's result page is missing | Two reviews and two releases for a few minutes' gap                                               |
| One pull request, and accept a few minutes after the merge (chosen) | One review, one release                              | For a few minutes after the merge, the page after a Slack install can be a 404 (see Consequences) |

## Decision

### The addresses

| Page                         | English                     | Swedish                            | Old English            | Old Swedish                  |
| ---------------------------- | --------------------------- | ---------------------------------- | ---------------------- | ---------------------------- |
| The list                     | `/apps`                     | `/sv/appar`                        | none                   | none                         |
| The `fidant` command         | `/apps/cli`                 | `/sv/appar/cli`                    | `/cli`                 | `/sv/cli`                    |
| The Slack app                | `/apps/slack`               | `/sv/appar/slack`                  | `/slack`               | `/sv/slack`                  |
| After a Slack install        | `/apps/slack/installed`     | `/sv/appar/slack/installerad`      | `/slack/installed`     | `/sv/slack/installerad`      |
| After a failed Slack install | `/apps/slack/not-installed` | `/sv/appar/slack/inte-installerad` | `/slack/not-installed` | `/sv/slack/inte-installerad` |

- Each of the 8 old addresses answers a 301 to its new one, for good, on fidant.se through `MOVED` in `apps/infra/edge/site.js` and on the local stack through `moved` in `apps/server/src/server.ts`, the same lists that redirect `/technical` and `/secret`. Like those, the redirect is relative, keeps the query and takes a trailing slash.
- `/slack/oauth` and `/slack/command` don't move. They are the signaling container's routes, not pages, and the Slack app's redirect URL and command URL name them. So the Slack app's settings and its manifest need no change.
- The signaling container sends the browser on to the new result pages: `SLACK_INSTALLED_PAGE` and `SLACK_NOT_INSTALLED_PAGE` in `packages/protocol/src/slack.ts`.
- `/apps` lists the Slack app and the `fidant` command, with a link to each page. Its text says nothing about keys, traces or what anyone sees; the two pages keep saying that.

### Replacements to 0032

- In "The commands", the page that lists all three is `/apps/slack`, not `/slack`.
- In "The install", `/slack` (`/sv/slack`) reads `/apps/slack` (`/sv/appar/slack`), `/slack/installed` reads `/apps/slack/installed`, `/slack/not-installed` reads `/apps/slack/not-installed`, `/sv/slack/installerad` reads `/sv/appar/slack/installerad`, and `/sv/slack/inte-installerad` reads `/sv/appar/slack/inte-installerad`. The same holds in its Consequences.
- In its Runbook, step 5's check must print `302 https://fidant.se/apps/slack/not-installed`, not `302 https://fidant.se/slack/not-installed`. The check that follows it reads: "Add to Slack" on `/apps/slack`, then Allow in a workspace, landing on `/apps/slack/installed`, and `/fidant` answering there prove that the client secret matches the app's.

## Consequences

- The merge's infra deploy (`deploy-infra.yml`, which deploys the new edge function) and its release (`release.yml`, which uploads the new pages and, because `server.ts` changed, a new signaling image) run in no fixed order (0023). Until both have ended, the moved pages and `/apps` can be a 404, and so can an install's result page:
  - When the release comes first, the old edge function doesn't know the new addresses, so `/apps`, `/apps/cli`, `/apps/slack` and the rest get the 404 page. That includes the container sending the browser to `/apps/slack/installed`, and the footer's "Apps" link. The old addresses still serve their old pages.
  - When the infra deploy comes first, the new function redirects all 8 old addresses to new ones whose files the bucket doesn't hold yet, and sends the new addresses to files the bucket doesn't hold yet, so both get the bucket's bare 404, which CloudFront keeps for 10 seconds.
  - The install itself succeeds either way: the container finishes it before it sends the browser on. This was accepted for FID-655, so the change ships in one pull request.
- CloudFront caches no answer the edge function makes itself, so the redirects take effect when the function goes live. The release invalidates `/*`, so edges then fetch the new pages.
- The release uploads with `aws s3 cp --recursive` and no `--delete`, so the old pages' files stay in the bucket. Nothing serves them: the function redirects their addresses before it looks for a file.
- Browsers keep a 301 with no `Cache-Control` for as long as they like, so this can't be undone by a revert: after one, a browser that kept `/cli` → `/apps/cli` would get a 404. Undoing it is a forward change that keeps the `/apps` addresses working, as pages or as redirects back.
- The edge function is at 10,207 of its 10,240 bytes (`apps/infra/src/edge.test.ts`), leaving almost no room for the next page or redirect, so FID-658 comes before the next page is added.

## Runbook

After the merge's `deploy-infra.yml` run and its release have both ended in `success`:

```sh
curl -sI https://fidant.se/slack | grep -iE '^(HTTP|location)'
```

- It must print two lines: `HTTP/2 301` and `location: /apps/slack`. A `200` or the 404 page means the new edge function isn't live: check the newest `deploy-infra.yml` run.

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://fidant.se/apps/slack/installed
```

- It must print `200`. A `404` means the release hasn't uploaded the new pages, or edges still hold the old answer: check the newest `release.yml` run.

```sh
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' --max-time 10 'https://sto.signal.fidant.se/slack/oauth?error=access_denied'
```

- It must print `302 https://fidant.se/apps/slack/not-installed`. `302 https://fidant.se/slack/not-installed` means the signaling task still runs the old image: check the newest `release.yml` run and the image check in `AGENTS.md`'s `FidantSignal` bullet.
