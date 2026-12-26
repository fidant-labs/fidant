# 0205: Fetch the hashing scripts as the page opens

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-1010
- Features: send, request, hosting

## Context

The send page and a request link's page hash what they send. When it comes to more than 4 MiB, a worker does it, so that a transfer that starts meanwhile isn't slowed. Until now the page fetched the two scripts for that, `worker-hasher` and `hash-worker`, only when somebody added that much.

So the CDN, which AWS runs, could see from which IP address, and when, somebody added more than 4 MiB. Secrets and texts can't come to that much, so it also saw that at least one file was among it. It couldn't see the file's name, size or content, or who gets it. On a request link's page the page's address, which holds the link ID, came from the same visitor. The browser may keep a script for a year, so only the first such file in each release that changed the scripts made a request.

Our site and `docs/how-fidant-works/` said that no script request shows whether somebody sends a file or a secret. That was wrong.

## Options considered

Sizes are from the production build of 2026-12-26, compressed with Brotli at level 11.

| Option                                                         | Cost                                                                                                                  | Against                                                                                                                                                                                           |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Correct the text                                            | None.                                                                                                                 | The trace stays.                                                                                                                                                                                  |
| B. Fetch both scripts for everyone when the page opens         | 1,602 bytes (395 and 1,207) and two requests on a first visit, next to about 80 bytes more in the page's own scripts. | Every visitor pays, also those who add nothing.                                                                                                                                                   |
| C. Use the worker for everything that is added, small or large | The same bytes, only for those who add something.                                                                     | The request then shows that somebody added something.                                                                                                                                             |
| D. Put the worker's code in the page's script                  | No request at all.                                                                                                    | A worker made from code in the page needs `blob:` in `worker-src`, which our `Content-Security-Policy` doesn't allow, and which would let a script injected in the page start workers of its own. |

For B, the page's HTML could name the scripts, as it does for the page's own. That covers a page load, but not a move to the send page inside the app, so the page would need code for that as well.

## Decision

Option B. It costs little and removes the trace instead of describing it.

1. `fetchHasher` in `apps/web/src/lib/hash.ts` fetches both scripts once per tab. The send page and a request link's page call it as they open (`use-prepared.ts`), whether they were loaded or reached inside the app, in either language, and whatever they will send. It starts the worker once and ends it, which puts the worker's script in the browser's cache.
2. The page doesn't wait for it. A hash of more than 4 MiB waits at most 5 s for scripts that are still on their way.
3. If the scripts couldn't be fetched, the page doesn't ask again. It hashes on its own thread, as it already did when the worker failed.

## Consequences

- The two requests say only that somebody opened the send page or a request link's page, which the page's address or its own script says already.
- One case is left. Each hash of more than 4 MiB starts a new worker, whose script the browser takes from its cache. A browser that no longer holds it there, or that keeps no cache, fetches it again, and the CDN then sees what it saw before. The site's text and `docs/how-fidant-works/` say so.
- In a tab where the fetch failed, a transfer that starts while a large file is hashed is slower, until the page is loaded again.
- `/send` loads 307,741 bytes of script in Lighthouse, of the 310,000 that `apps/web/lighthouserc.json` allows. The build's own check of that budget counts only the scripts that the page's HTML names, so it leaves these two out.
- 0198 says that adding more than 4 MiB fetches a script. That was so on the day it was written. Its decision doesn't rest on it, and its option B, a version check each time somebody sends, would now add a trace where there is almost none.
