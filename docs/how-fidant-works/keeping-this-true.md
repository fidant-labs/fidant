# Keeping this true

A pull request that changes security or data flow updates this document (`docs/how-fidant-works.md` and the files in `docs/how-fidant-works/`) in the same pull request. That covers keys, encryption, the link format, frames, signaling messages, the connection paths and relay, what the server or relay sees, keeps or logs, limits, HTTP headers, and any new mode of transfer.

That includes "Every path and its traces", the `/how/traces` explorer's text (`traces-en.ts` and `traces-sv.ts`), the word list's (`glossary-en.ts` and `glossary-sv.ts`), the protection table's (`protect-en.ts` and `protect-sv.ts`) and, for the CLI, the `/how/cli` page's text (`cli-en.ts` and `cli-sv.ts`).

The web pages explain the same things for readers, and change with it:

- The `/how/<step>` pages and the Details pages: the `technical` text in `apps/web/src/i18n/en.ts` and `sv.ts`, a reader's version of this document, split over the pages by `STEPS` and `DETAILS` in `apps/web/src/pages/how/step-list.ts`.
- `/how`, `/privacy`, `/security` and the landing page, wherever they say something the change makes untrue.
- `/how/cli`: the `cli` text in `apps/web/src/i18n/cli-en.ts` and `cli-sv.ts`, a reader's version of what this document says about the CLI, its requests and its traces. Except where the text about requests says what `fidant submit` shows, and where `/security` says what code the CLI runs and how that code reaches you, the other web text describes the web app and only links to `/how/cli` and the CLI's short page, `/apps/cli`, for the CLI.
