# Features

What Fidant can do, and where each feature's decisions, work and code are. Start here to find the decision records that hold for a feature, instead of reading every record in `docs/decisions/`. Each record names the features it decides by their ids in its `Features:` line, so a new record touches no line here (FID-793). To list a feature's records, run `git grep -lE '^- Features:.* <id>(,|$)' docs/decisions/` with the id from the table, for example `send`. Records are never rewritten, so a record of another feature can amend one of them. Before relying on a record, find what amends it: `git grep -l <its number> docs/decisions/` lists every record that names it.

A pull request that changes what a user or operator can do updates this list, and one that adds a decision record gives it a `Features:` line. `apps/e2e/src/features.test.ts` fails when a record that is not superseded has no `Features:` line or names an id that isn't in the table, when two rows share an id or no such record names a row's id, and when a row names a path or spec that doesn't exist.

For an example that uses request links, a template link and the CLI together, see [the lunch order demo](lunch-order-demo.md).

Status: **shipped** (on fidant.se), **partial** (shipped in part, or on one sender only), **off** (built but turned off), **planned** (decided, not built).

| Feature | Status | Id | Linear | Code | End-to-end specs |
| --- | --- | --- | --- | --- | --- |
| Send files and a secret on one link from the send page, with a safety number | shipped | `send` | Free version, CLI | `apps/web/src/pages/send/`, `apps/web/src/pages/receive/`, `packages/transfer/`, `apps/cli/src/secret-input.ts` | `smoke`, `delivery`, `menu`, `secret`, `chat`, `safety-number`, `fingerprint`, `large-files`, `hostile-path` |
| Request a file with request links, several per form, from one person or a group, several senders at once and a limit on how many submissions a group link takes, with a form built on the page or from a template link, an optional safety number and the requester's name, if they give one, or a link for files or, with `--secret`, a secret from the CLI (`fidant request`, which in a terminal asks before it saves or shows one unless `-y` is given, with `--file <label>` for each file it asks for, `--group` for a group, `--from` for the requester's name, `--check` for the safety number or `--max-size` for one person's size limit); instructions for AI agents in `/llms.txt`, with the template link's format and JSON Schema at `/request-template.txt` | shipped | `request` | Request file | `apps/web/src/pages/request/`, `apps/web/src/pages/submit/`, `apps/web/src/agent-files.ts`, `apps/cli/src/request-command.ts` | `request` |
| Signaling server and its limits | shipped | `signaling` | Free version | `apps/server/src/signaling.ts`, `packages/protocol/src/signaling.ts` | `takeover`, `server-restart`, `loading` |
| Recover a dropped connection, also while `fidant request` receives a file, but not with `--group` | shipped | `recovery` | Free version | `packages/transfer/src/peer.ts`, `packages/transfer/src/sender-controller.ts`, `apps/cli/src/receiver.ts` | `interruptions`, `networks` (`@recovery`), `request` |
| Relay (TURN) as a fallback, asked for per link | partial | `relay` | Relay off by default, Relay limits | `apps/server/src/turn.ts`, `apps/server/src/relays.ts`, `apps/infra/relay/install.sh` | `relay`, `cli-relay`, `networks` |
| Email a link | off | `email` | Verified transfers | `apps/server/src/mail.ts` | `sent-by-email` |
| Verified transfers: BankID, signed receipt, audit log | planned | `verified` | Verified transfers | none yet | none yet |
| The CLI: send from a terminal, a script or CI, submit files, texts and picks to a request link, and receive into a folder on a request link, one file or several labelled ones, with an optional size limit, or a group's files, or a secret, which a terminal shows, and, on macOS, the quarantine mark on what it saves | shipped | `cli` | CLI | `apps/cli/src/`, `apps/cli/src/parity.ts` for gaps | `cli-send`, `cli-menu`, `request` |
| The CLI hands a file to the send page (`fidant browser`) | shipped | `handoff` | CLI | `apps/cli/src/handoff.ts`, `packages/protocol/src/handoff.ts`, `apps/web/src/pages/send/`, `apps/web/src/lib/local-file.ts` | `cli-handoff`, `send-speed` (opt-in) |
| CLI install, release and version floor | shipped | `cli-release` | CLI | `apps/cli/src/floor.ts`, `packages/transfer/src/cli-floor.ts`, `.github/workflows/cli-release.yml` | `cli-floor`, `version` |
| Slack and Mattermost commands | partial | `chat` | Secrets from Slack | `apps/server/src/slack.ts`, `apps/web/src/slack/`, `packages/protocol/src/slack.ts` | `slack`, `slack-install`, `slack-post`, `chat` |
| Leak checks and the end-to-end harness | shipped | `leaks` | Free version | `apps/e2e/` | `leaks`, and every spec through its recorded traffic |
| Hosting, release and deploys of fidant.se | shipped | `hosting` | Off the box, Path to production | `apps/infra/`, `.github/workflows/release.yml`, `.github/workflows/promote.yml` | `pages` |
| Pages, look and names | shipped | `pages` | Brand, Free version | `apps/web/src/pages/landing/`, `apps/web/src/pages/how/`, `apps/web/src/components/` | `pages`, `how`, `menu` |
| Agent tooling | partial | `agents` | Next issue factory | `.claude/`, `AGENTS.md` | none |
