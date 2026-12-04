Read by the `fidant-workflow:api-tester` agent as its repo notes, as this file stands at the merge base.

## Fidant specifics

The contracts are HTTP routes, signaling messages, BankID flows, signed receipts and the audit log.

- Paths: traversal is rejected in every encoding (`..`, `%2e%2e`, `%2f`, mixed and double-encoded). Which paths get a page, the receive copy, a file or a 404 is in the page-serving bullet of `docs/how-fidant-works.md`.
- Headers: every response the server's HTTP handler (`apps/server/src/server.ts`) sends or the CloudFront functions built from `apps/infra/edge/site.js` make, including `4xx`, `5xx` and early returns, carries the security headers (`content-security-policy`, `referrer-policy: no-referrer`, `x-content-type-options: nosniff`) and a correct `content-type`. Answers written outside that handler and those functions are outside this rule: the upgrade path (`apps/server/src/signaling.ts` and ws, its 101 included) and the error responses Node writes itself, such as its 400, 408, 413, 417 and 431; and, all in `docs/decisions/0023-hosting-off-the-box.md`, the load balancer's own answers on every name it answers and through the CDN on `/relay-secret/<id>`, which carry none of the headers; and, on the CDN's names, any answer the functions don't shape: CloudFront's own (its errors, and its http-to-https redirect: no page read states their headers, and in the part-3 trial on 2026-11-26 its 403 to a POST and its 301 to https carried none of the three headers and no HSTS) and any of 400 or more from the bucket, such as its 404 for a missing file, because CloudFront runs no response function on those. Every other answer the server's HTTP handler or the functions make keeps the rule; through the CDN, the server's answers on `/relay-secret/<id>` carry its headers and no HSTS. A CSP change that adds `unsafe-inline`, `unsafe-eval`, a wildcard or an external origin needs a reason in the briefing.
- What crosses the wire: the Invariants section of `AGENTS.md` and the exceptions `docs/invariant-exceptions.md` lists say what may go where. Flag file content, file names, file metadata (size, type) or keys in requests, signaling messages, query strings, headers and error responses. The key lives in the URL fragment, so flag client code that copies a key, the whole `location.hash` or a full `location.href` into a request.
- Contract agreement: when a status code, response shape or message type changes, the web client (`apps/web`) and the `fidant` command (`apps/cli`) handle the new form in the same diff.
- Bounded work: a signaling room or a BankID order an anonymous client can create has a limit on size, count or lifetime.
- Runs fully local: BankID has a local stub or test mode. Fixtures use synthetic data, never real tokens, BankID credentials or personal identity numbers.

## Reproductions

A reproduction may be a short `node` script that mounts `serveStatic` (or the changed handler) on `node:http` at port 0 with a temp directory as root and sends raw requests, as `apps/server/src/server.test.ts` does. It must write nothing inside the repository, so no build and no `pnpm start`.
