# 0206: Limit HTTP requests with a body and open connections

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-1013
- Features: signaling

This record adds two limits to those of 0006 (`0006-signaling-limits-and-turn-credentials.md`) and changes none of them. It amends 0139 (`0139-relay-proves-its-name.md`, "What the server answers") and 0032 (`0032-slack-and-mattermost-commands.md`) in one place: `/relay-secret/<id>` and `/slack/command` can also answer 503, and every answer to a request with a body closes the connection.

## Context

The server limits its WebSockets (0006). This record adds limits for its other connections and requests.

- Two routes read a body, `/relay-secret/<id>` and `/slack/command`, and each gives it 10 seconds. The other routes answer without reading one, so the server can close the connection once it has answered.
- Node's `maxConnections` limits a server's connections: at the limit, "Node.js will close the connection". It counts every connection, the upgraded WebSockets included (https://nodejs.org/docs/latest-v26.x/api/net.html, read 2026-12-26). Node's timeouts, `requestTimeout`, `headersTimeout` and `keepAliveTimeout`, are in its `http` documentation (https://nodejs.org/docs/latest-v26.x/api/http.html), and `docs/how-fidant-works/the-web-app-and-the-server.md` gives the values we set.
- The load balancer in front of the server on fidant.se, from AWS's documentation (read 2026-12-26):
  - It sends requests from several clients over one connection to the server, one after the other ([how it works](https://docs.aws.amazon.com/elasticloadbalancing/latest/userguide/how-elastic-load-balancing-works.html)).
  - It answers 502 when the server closes a connection that has a request outstanding ([troubleshooting](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-troubleshooting.html)).
  - The load balancer's own timeouts don't replace a limit in the server.

## Options considered

| Option                                                                                                             | For                                                         | Against                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A. Shorter `requestTimeout` and `headersTimeout`                                                                   | Settings only                                               | They limit time, not number. `requestTimeout` can't be below `headersTimeout`, which is 126 seconds on fidant.se. |
| B. `maxConnections` alone                                                                                          | One line                                                    | One number for all kinds of requests, so it reserves no room for health checks.                                   |
| C. `maxConnections`, a limit on requests with a body below it, and a closed connection after each of them (chosen) | Room is kept for health checks and requests without a body. | A small wrapper around the routes. A sender of a body gets a new connection each time.                            |
| D. A limit for each client address                                                                                 | Shares the room between clients                             | Needs the forwarded address and a table of counts; not needed for this limit.                                     |

## Decision

Option C, in `apps/server/src/server.ts`.

- **A request that has a body gets `connection: close`**, whatever its path, and the server closes the connection after the answer. No page of ours posts to the server. Slack and the relay box do, and each request of theirs is normally complete before it is answered; a 503 can come earlier.
- **At most 200 requests with a body wait for their answer at once.** One more gets 503. The relay box sends one a minute, and one for each Slack command typed is far below 200.
- **A request with an `Expect` header other than `100-continue` gets 417 with the server's security headers and `connection: close`.** Nothing of ours sends such a header.
- **At most 1,500 connections**, `maxConnections`: the 1,000 WebSockets of 0006 and 500 more, which leaves room for health checks, requests without a body and page loads when the server serves the pages. A browser opens about 6 connections to load a page.
- **At 1,500 the server closes the new connection and every connection that has no request open** (`closeIdleConnections`), so the next one finds room. The load balancer keeps such connections for up to 2 minutes, so this keeps room for its health checks after a busy moment. Node counts a request as over once the server has written its whole answer, even while a slow reader is still receiving it.
- **WebSockets are left alone.** Node stops timing a connection when it is upgraded, and `closeIdleConnections` doesn't touch it. A socket stayed open 2 seconds past a `requestTimeout` lowered to 500 ms, and through `closeIdleConnections` (Node 26.13.1, one run).
- **The timeouts stay as they are.** `requestTimeout` and `headersTimeout` still end a request whose headers don't arrive.

## Consequences

- At the limit a visitor to fidant.se gets a 502 from the load balancer. The page treats it as a server it can't reach, as when the 1,000 sockets are taken. A browser that loads the pages from the server itself sees a closed connection, and a reload tries again.
- A relay box that gets 503 asks again a minute later. Someone who typed a Slack command sees Slack's own error and types it again.
- A request with a body costs the load balancer a new connection to the server each time.
- A connection closed at the limit to make room can carry a request the load balancer has just sent. That request gets a 502.
- It can also carry the end of an answer that a slow reader is still receiving, and that answer is cut off. In a local test an answer of 8 MB was cut and one of 1 MB arrived whole. The largest file the server serves is about 100 KB, and on fidant.se it serves no pages.
- Someone who is still sending a body when the server answers and closes may see a closed connection, or the load balancer's 502, instead of the answer.
- `maxConnections` follows `LIMITS.sockets`, so raising that limit keeps the 500. Whoever raises it checks that the task's memory holds both.
- `docs/how-fidant-works/the-web-app-and-the-server.md` lists the limits.
