# 0135: AI agents send files with the CLI

- Status: Accepted
- Date: 2026-12-10
- Linear: FID-256
- Features: send, request, cli

## Context

- FID-256 asks how an AI agent working for a person can send a file with Fidant, and leaves open the interface, who keeps the sender online, who sees the key, verified transfers, abuse, pricing and agents that talk to each other. It was written before the CLI could send.
- Since then the CLI sends from Node with no browser (0041), prints links for scripts with `--print-links` (0061), runs in CI (0063) and receives files with `fidant request` (0106, 0128). The "For AI agents" section of `/llms.txt` (`apps/web/src/agent-files.ts`) tells an agent how to use it.
- Fidant doesn't store the files people send, so a link works only while its sender runs. An agent's shell call often ends within minutes, and a recipient may open the link hours later.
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
| The user's own computer        | The sender's own machine, as 0041 has it. No exception. | A cloud agent has no supported way to send.                                                                |
| Also a remote or cloud sandbox | Serves cloud agents.                                    | Whoever runs the sandbox can read the file and the keys, so it needs a new exception to the key invariant. |

## Decision

1. **Interface.** An agent sends with the CLI, `fidant send --print-links`. We host no HTTP API for sending. A local MCP server isn't ruled out: FID-836 holds it, and first has to settle how a link reaches the user without passing the model.
2. **Where.** The agent runs `fidant send` or `fidant submit` on the user's own computer. In a remote or cloud sandbox it sends the user to the send page instead. The CLI can't tell that it runs in a sandbox, so this is guidance, not a block. CI stays as 0063 has it, and `fidant request` as 0106 has it.
3. **Staying online.** The agent starts the CLI in the background. It runs until every recipient has finished or `--wait` runs out for those who haven't started: 10 minutes for `fidant send` and 2 for `fidant submit`, unless the agent sets it longer. The computer has to stay on that long. We run no sender for anyone, because it would hold the file and its key.
4. **Who sees what.** The model provider sees what the agent reads and types: the command with the file's path and the `--to` names, the file's content if the agent opens it, a link if the agent reads it, and what the CLI prints, which for `fidant request` includes the received file's name and size. Opening the file or reading a link is the agent's own act, as 0106 says of a received file. So the agent writes the links to a file and lets the user open it, and reads them only when the user asks. `/llms.txt` says this about links and received files. FID-838 adds the file being sent and the command.
5. **Verified transfers.** An agent sends only peer-to-peer transfers. A verified transfer rests on people identifying themselves with BankID (0002), which an agent can't do for them.
6. **Abuse.** No limit is made for agents. The server counts sockets, messages and addresses, whatever the client is (0006, `LIMITS` in `apps/server/src/signaling.ts`), and a script can already drive the CLI. Those limits hold how much one address does at once, not how many files it sends over time. The file's bytes don't pass our servers, and we deliver no links (0030). They pass our relay only when the sender allows it with `--relay`, which is off by default, and a direct connection fails. 0021 caps what the relay costs for everyone together. A share per address is proposed in 0043 and not built.
7. **Pricing.** Waiting for a recipient to open the link gives no reason to charge: it holds one socket on our server and no relay. What else may cost money isn't decided here.
8. **Agents that talk to each other.** Only a one-time handoff while both run: one agent runs `fidant request`, the other `fidant submit`. The request link holds no secret (0071), so both may read it. The receiving agent treats the file as untrusted input. FID-837 documents this and decides how the receiver knows who sent the file. We build no lasting pairing, mailbox or message channel: a mailbox is storage, and a lasting pairing shows our server which agents talk, and when.

## Consequences

- No code, page or exception changes, and this record amends no other.
- An agent that has only a cloud sandbox has no supported way to send a file itself.
- A recipient who opens the link after the CLI has stopped gets nothing, so the agent has to tell the user.
- Sending from a sandbox, if it is wanted later, needs a new record and an entry in `docs/invariant-exceptions.md`.
- Follow-ups: FID-836 (a local MCP server), FID-837 (the handoff between agents) and FID-838 (the text on what the model provider sees).
