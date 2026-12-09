# Features

What Fidant can do, and where each feature's decisions, work and code are. Start here to find the decision records that hold for a feature, instead of reading every record in `docs/decisions/`. A row lists the records that decide its feature, but records are never rewritten, so a record in another row can amend one of them. Before relying on a record, find what amends it: `git grep -l <its number> docs/decisions/` lists every record that names it.

A pull request that adds a decision record or changes what a user or operator can do updates this list. `apps/e2e/src/features.test.ts` fails when a record that is not superseded is missing from every row, and when a row names a record, path or spec that doesn't exist.

Status: **shipped** (on fidant.se), **partial** (shipped in part, or on one sender only), **off** (built but turned off), **planned** (decided, not built).

| Feature | Status | Decision records | Linear | Code | End-to-end specs |
| --- | --- | --- | --- | --- | --- |
| Send files and a secret on one link from the send page, with a safety number | shipped | 0017, 0024, 0032, 0034, 0036, 0054, 0061, 0062, 0064, 0093, 0110, 0111, 0113, 0114, 0117 | Free version, CLI | `apps/web/src/send/`, `apps/web/src/receive/`, `packages/transfer/`, `apps/cli/src/secret-input.ts` | `smoke`, `delivery`, `menu`, `secret`, `chat`, `safety-number`, `fingerprint`, `large-files`, `hostile-path` |
| Request a file with request links, several per form, from one person or a group, several senders at once, with a form built on the page or from a template link and an optional safety number | shipped | 0063, 0071, 0074, 0084, 0105, 0106, 0107, 0108, 0109, 0112, 0113, 0114, 0115, 0116, 0118, 0119, 0120 | Request file | `apps/web/src/request/`, `apps/web/src/send/` | `request` |
| Instructions for AI agents: a section in `/llms.txt` on sending with the CLI and asking with request links, and the template link's format at `/request-template.txt` with its JSON Schema | shipped | 0061, 0106, 0119 | Request | `apps/web/src/agent-files.ts` | none |
| Signaling server and its limits | shipped | 0006, 0015, 0016, 0018, 0023, 0025, 0031, 0033, 0036, 0039, 0043, 0044, 0065, 0074, 0117, 0118 | Free version | `apps/server/src/signaling.ts`, `packages/protocol/src/signaling.ts` | `takeover`, `server-restart`, `loading` |
| Recover a dropped connection | shipped | 0031, 0033, 0036, 0039, 0050, 0073, 0097 | Free version | `packages/transfer/src/peer.ts`, `packages/transfer/src/sender-controller.ts` | `interruptions`, `networks` (`@recovery`) |
| Relay (TURN) as a fallback, asked for per link | partial | 0007, 0008, 0009, 0010, 0011, 0013, 0015, 0019, 0020, 0021, 0023, 0024, 0031, 0036, 0038, 0043, 0044, 0050, 0060, 0089, 0090, 0097, 0098 | Relay off by default, Relay limits | `apps/server/src/turn.ts`, `apps/server/src/relays.ts`, `apps/infra/relay/install.sh` | `relay`, `cli-relay`, `networks` |
| Email a link | off | 0012, 0014, 0016, 0023, 0030, 0031, 0032, 0033, 0064 | Verified transfers | `apps/server/src/mail.ts` | `sent-by-email` |
| Verified transfers: BankID, signed receipt, audit log | planned | 0002, 0003, 0004, 0012, 0043, 0064 | Verified transfers | none yet | none yet |
| The CLI: send from a terminal, a script or CI | shipped | 0041, 0043, 0046, 0049, 0050, 0054, 0055, 0057, 0061, 0063, 0069, 0070, 0071, 0073, 0080, 0081, 0085, 0093, 0096, 0097, 0100, 0101, 0102, 0104, 0105, 0106, 0107, 0110, 0111, 0114 | CLI | `apps/cli/src/`, `apps/cli/src/parity.ts` for gaps | `cli-send`, `cli-menu` |
| The CLI hands a file to the send page (`fidant browser`) | shipped | 0040, 0042, 0047, 0048, 0052, 0055, 0058, 0078, 0082, 0085, 0094, 0095, 0099, 0101, 0103, 0110, 0111 | CLI | `apps/cli/src/handoff.ts`, `packages/protocol/src/handoff.ts`, `apps/web/src/send/`, `apps/web/src/lib/local-file.ts` | `cli-handoff`, `send-speed` (opt-in) |
| CLI install, release and version floor | shipped | 0055, 0056, 0068, 0075, 0076, 0077, 0092, 0111, 0114 | CLI | `apps/cli/src/floor.ts`, `packages/transfer/src/cli-floor.ts`, `.github/workflows/cli-release.yml` | `cli-floor`, `version` |
| Slack and Mattermost commands | partial | 0032, 0072, 0110 | Secrets from Slack | `apps/server/src/slack.ts`, `apps/web/src/slack/`, `packages/protocol/src/slack.ts` | `slack`, `slack-install`, `slack-post`, `chat` |
| Leak checks and the end-to-end harness | shipped | 0001, 0027, 0037, 0049, 0051, 0071, 0079 | Free version | `apps/e2e/` | `leaks`, and every spec through its recorded traffic |
| Hosting, release and deploys of fidant.se | shipped | 0020, 0023, 0026, 0032, 0044, 0045, 0046, 0053, 0060, 0086, 0087, 0091 | Off the box, Path to production | `apps/infra/`, `.github/workflows/release.yml`, `.github/workflows/promote.yml` | `pages` |
| Pages, look and names | shipped | 0005, 0023, 0029, 0035, 0044, 0059, 0066 | Brand, Free version | `apps/web/src/landing/`, `apps/web/src/how/`, `apps/web/src/components/` | `pages`, `how`, `menu` |
| Agent tooling | partial | 0083, 0086, 0088 | Next issue factory | `.claude/`, `AGENTS.md` | none |
