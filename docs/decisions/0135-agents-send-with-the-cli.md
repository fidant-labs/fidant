# 0135: AI agents send files with the CLI

- Status: Proposed
- Date: 2026-12-10
- Linear: FID-256
- Features: send, request, cli

## Context

- FID-256 asks how an AI agent working for a person can send a file with Fidant, and leaves open the interface, who keeps the sender online, who sees the key, verified transfers, abuse, pricing and agents that talk to each other. It was written before the CLI could send.
- Since then the CLI sends from Node with no browser (0041), prints links for scripts with `--print-links` (0061), runs in CI (0063) and receives files with `fidant request` (0106, 0128). The "For AI agents" section of `/llms.txt` (`apps/web/src/agent-files.ts`) tells an agent how to use it.
- Fidant stores nothing, so a link works only while its sender runs. An agent's shell call often ends within minutes, and a recipient may open the link hours later.
- A link holds its key. What an agent reads goes to its model provider.
- `docs/invariant-exceptions.md` lets keys live in the CLI's memory on a CI runner for a sender, and in an AI agent's sandbox only for `fidant request`.

## Options considered

### The interface

| Option                   | For                                                                    | Against                                                                                           |
| ------------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| The CLI                  | Shipped. The same core, keys and limits as the send page.              | Needs a shell and an install, and must keep running.                                              |
| An HTTP API that we host | No install. Works from any agent.                                      | Our server would hold the file and its key, which the first two invariants in `AGENTS.md` forbid. |
| A local MCP server       | Reaches desktop AI apps with no shell, and can outlive one shell call. | Not built. A tool's result goes to the model by default, so a link would too.                     |
| Only the send page       | Nothing to build or install.                                           | The agent can't send the file itself.                                                             |

### Where the agent may send from

| Option                         | For                                                     | Against                                                                                                    |
| ------------------------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| The user's own computer        | The sender's own machine, as 0041 has it. No exception. | A cloud agent can't send the file itself.                                                                  |
| Also a remote or cloud sandbox | Serves cloud agents.                                    | Whoever runs the sandbox can read the file and the keys, so it needs a new exception to the key invariant. |
