# 0210: Share the places for waiting bodies between client addresses

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-1015
- Features: signaling

This record amends 0206 (`0206-limit-http-requests-and-connections.md`), which stays Accepted. Read it with the rows under "Replacements". Like 0206, it adds a case to 0139 (`0139-relay-proves-its-name.md`, "What the server answers") and 0032 (`0032-slack-and-mattermost-commands.md`): `/relay-secret/<id>` and `/slack/command` also answer 400 to a request with a body that a trusted proxy passes on with more than one `X-Forwarded-For` line.

## Context

- 0206 lets at most 200 requests with a body wait for their answer at once, and left out a limit for each client address. All clients share the same 200.
- Two features need a place: a Slack command, and a relay box that asks for its secret. Both send a small body at once, and the server answers as soon as it has it.
- Signaling already limits its sockets to 32 for each client address (0006), and has the rule for what a client address is (0006, amended by 0023): the connection's own address or, from a trusted proxy, the last entry of `X-Forwarded-For`, with an IPv6 address counted by its /64.

## Options considered

| Option                                                                         | For                                               | Against                                                                  |
| ------------------------------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------ |
| A. The 200 places alone, as in 0206                                            | No address is held for a request                  | Doesn't share the places between clients                                 |
| B. At most 32 for each client address, by signaling's rule and number (chosen) | Shares the places. Reuses the rule and the number | The server holds the client's address in memory while the request waits  |
| C. Places reserved for Slack and the relay boxes                               | Protects exactly the two features                 | The server knows who sent a request only once it has read and checked it |

## Decision

Option B, in `limitBodies` in `apps/server/src/server.ts`.

- **At most 32 requests with a body wait for each client address** (`LIMITS.socketsPerAddress`), and at most 200 in total, as before. One more of either gets 503. The place is given back when the answer is sent or the connection closes.
- **The address is the one signaling counts** (`requestAddress` in `apps/server/src/signaling.ts`, used by both).
- **A request with a body that a trusted proxy passes on with more than one `X-Forwarded-For` line gets 400**, as an upgrade does. The load balancer on fidant.se joined such lines into one when observed on 2026-11-27 (0023), so none is expected there.
- **The address is only a key in a count in memory.** It leaves when the address has no request waiting, and it is never logged.

### Replacements

| Where it says                                                                                        | Read                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0206, Options considered, D: "not needed for this limit"                                             | Chosen later for requests with a body, by 0210.                                                                                                     |
| 0206, Decision: "At most 200 requests with a body wait for their answer at once. One more gets 503." | At most 200 requests with a body wait for their answer at once, and at most 32 of them for each client address. One more of either gets 503 (0210). |

## Consequences

- The 200 in total still apply, so a client under its 32 can also get 503.
- The relay box sends one request a minute. Slack sends commands from its own servers, so commands from many workspaces can count for one address. Each place is taken only until the command is answered, so 32 at once is far above what we expect. If Slack users see its error while the server is healthy, look at this limit first: a refusal is not logged.
- Whoever changes `LIMITS.socketsPerAddress` changes this limit too.
- `docs/how-fidant-works/the-web-app-and-the-server.md` lists the limit, and `docs/how-fidant-works/what-the-server-and-relay-see-keep-and-log.md` and `docs/how-fidant-works/every-path-and-its-traces/where-traces-are-kept.md` list the address.
