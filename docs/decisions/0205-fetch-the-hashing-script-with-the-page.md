# 0205: Fetch the hashing script as the page opens

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-1010
- Features: send, request, hosting

## Context

The send page and a request link's page hash what they send. When it comes to more than 4 MiB, a worker does it, so that a transfer that starts meanwhile isn't slowed. Until now the page fetched two scripts for that only when somebody added that much: `worker-hasher`, which starts the worker, and `hash-worker`, the worker's own.

So the CDN, which AWS runs, could see from which IP address, and when, somebody added more than 4 MiB. Secrets and texts can't come to that much, so it also saw that at least one file was among it. It couldn't see the file's name, size or content, or who gets it. On a request link's page the page's address, which holds the link ID, came from the same visitor. The browser may keep a script for a year, so only the first such file in each release that changed the scripts made a request.

Our site and `docs/how-fidant-works/` said that no script request shows whether somebody sends a file or a secret. That was wrong. They also said that the send page's address never shows it. That was wrong too: `fidant browser` opens `/send/file`, which no link on the site leads to.

## Options considered

Sizes are from the production build of 2026-12-26, compressed with Brotli at level 11.

| Option                                                                                                                  | Cost                                                                                                 | Against                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Correct the text                                                                                                     | None.                                                                                                | The trace stays.                                                                                                                                                                                  |
| B. Fetch the worker's script for everyone when the page opens, and put the code that starts it in the page's own script | 1,207 bytes and one request on a first visit, next to 304 bytes more in the page's own scripts.      | Every visitor pays, also those who add nothing.                                                                                                                                                   |
| C. As B, but keep the code that starts the worker in a script of its own                                                | 1,602 bytes (395 and 1,207) and two requests, next to about 80 bytes more in the page's own scripts. | As B, with one request more. A script of its own saved bytes only while most visitors never fetched it.                                                                                           |
| D. Use the worker for everything that is added, small or large                                                          | The same bytes, only for those who add something.                                                    | The request then shows that somebody added something.                                                                                                                                             |
| E. Put the worker's code in the page's script too                                                                       | No request at all.                                                                                   | A worker made from code in the page needs `blob:` in `worker-src`, which our `Content-Security-Policy` doesn't allow, and which would let a script injected in the page start workers of its own. |

For B, the page's HTML could name the script, as it does for the page's own. That covers a page load, but not a move to the send page inside the app, so the page would need code for that as well.

## Decision

Option B. It costs little and removes the trace instead of describing it.

1. `tryWorker` in `apps/web/src/lib/hash.ts` starts the worker once per tab and ends it, which puts its script in the browser's cache. The send page and a request link's page call it as they open (`use-prepared.ts`), whether they were loaded or reached inside the app, in either language, and whatever they will send.
2. The page doesn't wait for it. A hash of more than 4 MiB does, until the worker has started or 5 s have passed since the page opened.
3. If the script couldn't be fetched, or the worker didn't start within those 5 s, the tab doesn't ask again. It hashes on the page's thread, as it already did when the worker failed.

## Consequences

- The request says only that somebody opened the send page or a request link's page, which the page's address or its own script says already.
- One case is left. Each hash of more than 4 MiB starts a new worker, whose script the browser takes from its cache. A browser that doesn't hold it there fetches it again, and the CDN then sees what it saw before. The site's text and `docs/how-fidant-works/` say so.
- `/send/file` stays, because released CLIs open it, so a load of it still tells the CDN that the CLI hands over a file. The same texts now say so.
- In a tab where the script couldn't be fetched, or the worker took more than 5 s to start as the page opened, large files are hashed on the page's thread until the page is loaded again, so a transfer that starts meanwhile is slower. We accept that for a slow start rather than ask for the script again, which would bring the trace back.
- `/send` loads about 307,600 bytes of script, uncompressed, by Lighthouse's count, of the 310,000 that `apps/web/lighthouserc.json` allows. Lighthouse counts only the headers of the worker's script, not its body of 2,568 bytes, so the page's real total is about 310,200, just over that number. No check counts it that way: the build's own check of the budget counts the scripts that the page's HTML names, 307,209 bytes, and leaves the worker's out.
- 0198 says that adding more than 4 MiB fetches a script. That was so on the day it was written. Its decision doesn't rest on it, and its option B, a version check each time somebody sends, would now add a trace where there is almost none.
