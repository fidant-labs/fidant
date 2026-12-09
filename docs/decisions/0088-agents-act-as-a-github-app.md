# 0088: Agents act on GitHub as a GitHub App

- Status: Proposed
- Date: 2026-12-04
- Linear: FID-187
- Features: agents

## Context

- Agents (Claude Code sessions) push, open pull requests, comment and merge with the GitHub credentials of the maintainer whose laptop they run on: git over SSH with that maintainer's key (the remote is `git@github.com:fidant-labs/fidant.git`) and `gh` with that maintainer's stored token. GitHub can't tell an agent from its maintainer.
- The repository's branch rulesets, as `gh api repos/fidant-labs/fidant/rulesets/<id>` printed them on 2026-12-04:
  - `main` (`27900159`): changes land only through a pull request, with 0 required approvals and the required check `check`. No bypass.
  - `sensitive-paths` (`27908885`): on `main`, one approval from a member of the `maintainers` team (team ID `20841646`) for a pull request that touches the paths that AGENTS.md lists under Merging. Repository admins may bypass it, on pull requests only.
  - `production` (`28080266`): refuses deleting `production` or moving it other than forward. No bypass.
  - `production-maintainers` (`28080270`): "Restrict updates" on `production`. Its bypass list holds the `maintainers` team and deploy keys (0026).
- "Pull request authors cannot approve their own pull requests" (https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/approving-a-pull-request-with-required-reviews). An agent's pull request is its maintainer's own, so on sensitive paths it needs the other maintainer's approval or an admin bypass. The bypass has become routine (#88, #95, #96).
- With "Restrict updates", "only users with bypass permissions can push" to the branch (https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets). An agent's push comes from a `maintainers` member, so `production-maintainers` lets it through. Only the Claude Code hook `.claude/scripts/production-guard.sh` stops the commands it knows, and 0020 calls it a guardrail.
- Pushes, merges and comments by agents look like a person's.
- AGENTS.md's Merging rules key on who opened a pull request. Agents merge only one that a `maintainers` member opened, and the `Claude review` job runs only for the user IDs in its `if:` (`633855` and `12341157`, daviddm and Finnepinnen), which `apps/e2e/src/workflows.test.ts` pins. Before an agent merges, every commit author must be a `maintainers` login (AGENTS.md, Agent workflow).
- The organization requires two-factor authentication (FID-168) and is on GitHub's Free plan (0083). The repository already uses one GitHub App, `fidant-tap-release`, which releases the command to the tap (0075).

## Options considered

### A machine user

A GitHub account for agents, with the Write role on this repository only, as an outside collaborator, and a fine-grained personal access token limited to this repository and to the permissions under Decision.

- For: one static token. Git and `gh` read it with no minting and no refresh, and git could keep SSH with a key of the account's own.
- For: it is a user, so every `gh` command that asks who is signed in works as it does for a maintainer.
- Against: the organization requires two-factor authentication, so someone holds its second factor and its recovery codes. GitHub's terms make one person own a machine account, "ultimately responsible for the machine's actions" (https://docs.github.com/en/site-policy/github-terms/github-terms-of-service#3-account-requirements).
- Against: the token is a long-lived secret on each laptop. Fine-grained tokens expire within 366 days under the organization's default policy (https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/setting-a-personal-access-token-policy-for-your-organization), and whoever copies one acts as the agent until it expires or is revoked.
- Against: as an organization member it could be added to a team, `maintainers` included, and then pass both rulesets, and on a paid plan it would take a seat. As an outside collaborator it can't, since "Teams can only be made up of members of your organization" (https://docs.github.com/en/organizations/organizing-members-into-teams/about-teams), but nothing stops someone from inviting it as a member later.
- Against: GitHub shows its actions as a person's.

### A GitHub App (chosen)

An App owned by the `fidant-labs` organization and installed on this repository only. A session signs a JSON Web Token with the App's private key and trades it for an installation access token.

- For: "The installation access token will expire after 1 hour" (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app). A copied token works for at most an hour.
- For: its permissions are set when it is registered and its repositories when it is installed, and each token request can narrow both (same page).
- For: it is not an account. There is no second factor to hold and no person who owns it, and "unlike a user, a GitHub App does not consume a GitHub seat" (https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/deciding-when-to-build-a-github-app). It is not an organization member, so no team can hold it.
- For: "API requests made by an app installation are attributed to the app" (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation), and GitHub shows its login with `[bot]`.
- For: an App can have "up to 25 private keys" (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps), so each laptop holds its own, and one is deleted without touching the other.
- Against: the private key is a long-lived secret on each laptop, as the machine user's token is: whoever copies it mints tokens until the key is deleted.
- Against: each session mints its tokens and refreshes them, through code we keep. Git must use HTTPS, since an App has no SSH key.
- Against: `GET /user` is not among the endpoints an installation token can use (https://docs.github.com/en/rest/authentication/endpoints-available-for-github-app-installation-access-tokens), so a step that asks who is signed in, such as `gh api user`, fails.

### Who approves an agent's pull request on sensitive paths

With either identity, a maintainer is no longer the author of an agent's pull request, so GitHub lets any maintainer approve it, the one whose session opened it included.

- Any maintainer, the one whose session opened it included, as FID-187 proposes. For: no admin bypass and no wait for the other maintainer. Against: one maintainer and their own session can then change workflows, infra, `apps/server/relays.json` and `AGENTS.md`, and `deploy-infra.yml` and `promote.yml` ship the change at the merge.
- The other maintainer, as AGENTS.md says today (chosen). For: two people read every sensitive change, as now. Against: GitHub enforces only "a member of `maintainers`", so the rule binds the maintainers by agreement. A sensitive change still waits for the other maintainer.

## Decision

Agents act on GitHub as a GitHub App, `fidant-agent`, owned by `fidant-labs` and installed on `fidant-labs/fidant` only. A maintainer makes it with the runbook below. A later pull request then builds the session's plumbing, changes the rules listed under Consequences and sets this record Accepted. Until that pull request merges, agents keep their maintainer's credentials and every rule stays as it is.

### The App

- It is private ("Only on this account"), with no webhook and no user authorization. Its login is `fidant-agent[bot]`.
- It has these repository permissions (https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps) and no organization or account permission:

| Permission      | Access         | What agents use it for                                                                                                                                                                                                                                                               |
| --------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Contents        | Read and write | Pushing branches over HTTPS, which needs Contents (https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app), and merging, since `PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge` is a Contents write                |
| Pull requests   | Read and write | Opening, editing and readying pull requests, commenting on them, replying to review comments, and reading reviews and the timeline. `POST /repos/{owner}/{repo}/issues/{issue_number}/comments` and the timeline take Pull requests or Issues, so the App needs no Issues permission |
| Actions         | Read and write | Reading runs and their logs, and re-running failed jobs (`POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs`)                                                                                                                                                       |
| Checks          | Read-only      | Reading a pull request's check runs                                                                                                                                                                                                                                                  |
| Commit statuses | Read-only      | Reading a pull request's commit statuses                                                                                                                                                                                                                                             |
| Workflows       | Read and write | Pushing commits that change `.github/workflows/`, which needs Workflows as well as Contents (the permissions page above)                                                                                                                                                             |
| Metadata        | Read-only      | Required of every App. It also reads the rulesets                                                                                                                                                                                                                                    |

- Without Administration it can't change rulesets, environments, collaborators or settings other than the Actions ones under Consequences, and without organization permissions it can't change teams or members.

### What GitHub does with it

- Pull requests it opens and commits it pushes start `pull_request` and `push` workflows. Events made with the `GITHUB_TOKEN` start none, apart from the exceptions the page lists, such as `workflow_dispatch` and `repository_dispatch`, and "you can use a GitHub App installation access token or a personal access token instead" (https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow). So `Claude review` reviews its pull requests once its user ID is in the job's `if:`, and its merges to `main` start `promote.yml`, `deploy-infra.yml` and `command-release.yml` as a maintainer's do.
- `production-maintainers` refuses its pushes to `production`. A ruleset's bypass actor is an `Integration` (an App), `OrganizationAdmin`, `RepositoryRole`, `Team`, `DeployKey` or `User` (https://docs.github.com/en/rest/repos/rules), and that ruleset's list holds only the `maintainers` team and deploy keys. The App is neither, and it can join no team. Step 4 of the runbook tests this once. `production` still refuses deleting the branch or moving it back, for everyone.
- A bypass list names roles, teams and Apps (https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets), and `sensitive-paths` names only the repository admin role. An App gets permissions from its installation, not a role, so that bypass is not open to it, and an agent acting as the App can't merge with `--admin`.
- A maintainer's approval of its pull request satisfies `sensitive-paths`. The maintainer is not the author, and "For an approval from a team member to count, the team must have write permissions" (the available rules page), which `maintainers` has.
- It can approve a pull request it didn't open, since Pull requests write covers `POST /repos/{owner}/{repo}/pulls/{pull_number}/reviews`, and not its own. That approval counts for nothing: `main` asks for 0 approvals, `sensitive-paths` counts only `maintainers` members, and Merging in AGENTS.md counts only the approval of `github-actions[bot]` with a successful `Claude review` run on the same commit. GitHub doesn't stop it from posting one, so "agents never approve pull requests" stays a rule.

### How a session gets the identity

Only Claude Code sessions in this repository are set up to act as the App. The maintainer's own terminals, and everything else on the laptop, keep the maintainer's identity.

- `.claude/settings.json` gets a SessionStart hook with no matcher, so it runs on `startup`, `resume`, `clear`, `compact` and `fork`. It writes to the file that `CLAUDE_ENV_FILE` names, and "Each Bash command runs the file's contents as shell code before the command itself" (https://code.claude.com/docs/en/hooks#persist-environment-variables).
- When the laptop holds a key of the App, the hook writes:
  - git settings through `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>`, which "override values in configuration files" (https://git-scm.com/docs/git-config#ENVIRONMENT). `url.https://github.com/.insteadOf` is set to `git@github.com:` and to `ssh://git@github.com/`, so the SSH remote goes over HTTPS. `credential.helper` is set first to the empty string, which "resets the helper list to empty" (https://git-scm.com/docs/gitcredentials), and then to the token helper, so no credential helper that the maintainer set up answers. `user.name` is `fidant-agent[bot]` and `user.email` is `<bot user ID>+fidant-agent[bot]@users.noreply.github.com`, the form `{user.id}+{user.login}@users.noreply.github.com` that GitHub gives for its own bot (https://github.com/actions/checkout#push-a-commit-using-the-built-in-token), so GitHub links the commits to the App. On 2026-12-04, with git 2.54 on macOS, the empty helper kept a global `credential.https://github.com.helper` from answering, and both rewrites turned this repository's remote into `https://github.com/fidant-labs/fidant.git`.
  - `GIT_ALLOW_PROTOCOL=https:file`, so git uses no transport but HTTPS and local paths (https://git-scm.com/docs/git, Environment Variables). Git-config says "any protocol restrictions will be applied to the rewritten URL" (https://git-scm.com/docs/git-config, `url.<base>.insteadOf`), so a URL that would go over SSH fails instead of using the maintainer's key: one that neither rewrite matches, such as `github.com:fidant-labs/fidant.git`, and one that the maintainer's own `url.<base>.insteadOf` or `url.<base>.pushInsteadOf` rewrites to SSH. On 2026-12-04, with git 2.54 against local repositories, it failed a fetch that `insteadOf` and a push that `pushInsteadOf` rewrote to SSH.
  - `GIT_ASKPASS=false` and `GIT_TERMINAL_PROMPT=0`. Git asks the `GIT_ASKPASS` program before `core.askPass` and `SSH_ASKPASS` (https://git-scm.com/docs/gitcredentials), so no askpass program from the session's environment or the maintainer's config answers. `false` gives no answer, and git then fails instead of prompting. `GIT_TERMINAL_PROMPT=0` alone doesn't do this: it stops only the terminal prompt. On 2026-12-04, with git 2.54 against a local server, a `GIT_ASKPASS` program answered despite `GIT_TERMINAL_PROMPT=0`, and `GIT_ASKPASS=false` kept a `core.askPass` and an `SSH_ASKPASS` program from running.
  - a directory at the front of `PATH` that holds a `gh` wrapper, which sets `GH_TOKEN` from the token helper on every call. `GH_TOKEN` "takes precedence over previously stored credentials" (https://cli.github.com/manual/gh_help_environment). The hook also sets `GH_TOKEN` itself to a value GitHub refuses, so a `gh` that the wrapper doesn't start fails instead of acting as the maintainer.
- The token helper is a script in `.claude/scripts/`, tracked, with no secret in it. It reads the key, signs a JSON Web Token with RS256, `iat` 60 seconds back, `exp` at most 10 minutes ahead and `iss` the App's client ID (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app), and asks `POST /app/installations/<installation ID>/access_tokens` for a token limited to `fidant` and to the permissions above. Git sends the token as the password, with the user name `x-access-token` (the installation page above). The helper keeps the token in a file that only the user can read, and mints a new one once the kept one has less than 30 minutes left.
- Git asks its helper on each HTTPS request, and the wrapper asks on each `gh` call, so a session of many hours keeps getting fresh tokens. A single git or `gh` call that runs longer than 30 minutes can outlive its token. The skills' long watches, `gh run watch <run id> --exit-status` and `gh pr checks <number> --watch`, are such calls.
- When the helper can't mint a token, git and `gh` fail with a message that names what to fix. Git then has no credential helper, askpass program, prompt or SSH transport of the maintainer's to fall back on.
- On a laptop without a key the hook writes nothing and says so. It does the same when the home directory holds a `.netrc`, when `NETRC` is set, when the git config the session reads sets an `http.extraHeader` or an `http.<url>.extraHeader`, or when any URL in that config carries a login, as in `https://<user>:<token>@github.com/`: a `url.<base>.insteadOf` or `url.<base>.pushInsteadOf` base, a remote's `url` or `pushurl`, or a URL that `remote.pushDefault`, `branch.<name>.remote`, `branch.<name>.pushRemote` or `submodule.<name>.url` names. Git has libcurl read `.netrc` (`CURL_NETRC_OPTIONAL` in https://github.com/git/git/blob/master/http.c), libcurl reads the file that `NETRC` names from curl 8.16 (https://curl.se/libcurl/c/CURLOPT_NETRC.html), and git sends an extra header on every request (https://git-scm.com/docs/git-config, `http.extraHeader`). Either can send a login of the maintainer's before git asks its helper. An empty `http.extraHeader` doesn't clear an `http.<url>.extraHeader`. Git applies one rewrite to a URL, not a chain (https://git-scm.com/docs/git-config, `url.<base>.insteadOf`), so a rewrite of `https://github.com/` to a URL with a login sends that login, and git asks no helper for a URL that already holds one. On 2026-12-04, with git 2.54 against a local server, git sent a `.netrc` login before the helper's, an `http.<url>.extraHeader` despite an empty `http.extraHeader` after it, and, for a literal `https://github.com/` URL, the login of a maintainer's rewrite that held one, without asking the helper. Sessions on such a laptop act as the maintainer, as before, and the rules for that case stay.
- The App's client ID, installation ID and bot user ID are not secrets, and the follow-up commits them: the first two in the token helper, the bot user ID in the commit email, in `claude-review.yml`'s `if:` and in `apps/e2e/src/workflows.test.ts`.

### The private key

- Each maintainer generates a key of their own on the App's page. GitHub keeps only the public half, and a lost or leaked key is deleted on that page without touching the other.
- On macOS the key is a generic password in the login Keychain, with service `fidant-agent` and account `private-key`, holding the key file in base64. On Linux it is `~/.config/fidant-agent/private-key.pem`, mode 0600, in a directory with mode 0700. It is never in a tracked file, Linear or a pull request, and never printed.
- An item that `security` adds is readable through `security` without a prompt ("By default, the application which creates an item is trusted to access its data without warning", `man security`), so any process running as that user can read it, as it can the Linux file. The Keychain adds encryption while it is locked, not separation from the user's own processes.

### Approvals

- A pull request that the App opened and that touches sensitive paths is approved by the maintainer who did not run the session that opened it, which a line of its body names (Consequences). GitHub accepts either maintainer's approval, so this binds by agreement.
- A pull request outside the sensitive paths needs no person's approval, as now: an agent merges it on the bot reviewer's approval (AGENTS.md, Merging).
- This keeps the wait for the other maintainer that made the admin bypass routine (Context). GitHub would let the session's own maintainer approve instead, which is the first option under Options considered.

## Consequences

- An honest session acts as the App, and the rulesets bind what it does: `production-maintainers` refuses its push to `production`, and the production hook becomes a second layer behind that ruleset.
- It is not containment. A session runs as the maintainer's own user, so a process in it can use that maintainer's SSH agent, read their `gh` token, Keychain and AWS sign-in, run git or `gh` around the wrapper and the rewrites, and read every key on the laptop, the App's included. The App separates identities for agents that follow the rules. It doesn't stop a process that won't.
- The hooks page describes the file only for the session's Bash and PowerShell commands, so a hook that runs git or `gh` acts as the maintainer. The production guard only reads local refs.
- The Actions permission also lets a token approve workflow runs from forks, dispatch workflows, cancel runs, delete runs and their logs, turn workflows off and on, and change the repository's OIDC subject template (`PUT /repos/{owner}/{repo}/actions/oidc/customization/sub`), which shapes the `sub` claim that the roles in `apps/infra/src/ci.ts` trust. The follow-up makes it a rule that agents do none of these. A maintainer's credentials allow all of it today.
- Contents and Workflows let a token push a workflow file to any branch that no ruleset closes, and that workflow then runs on the push with the repository's secrets that no environment holds, as a maintainer's push can today.
- Whoever holds a key can open, push to and merge pull requests as the App, and an agent may merge one that the App opened on the bot reviewer's approval alone, which `promote.yml` then ships (0026). A maintainer's credentials allow the same today. If a key leaks, delete it on the App's page first. GitHub won't delete an App's only key until a new one exists (the private keys page), so with one key left, generate a new one first. Tokens the leaked key minted stay good for up to an hour, and suspending the installation in the organization's settings stops them at once, the other laptop's too: a suspended App "cannot access resources owned by that installation account" (https://docs.github.com/en/apps/maintaining-github-apps/suspending-a-github-app-installation). Then read the branches, pull requests and runs for actions nobody asked for.
- GitHub records `fidant-agent[bot]` as the one who opened and pushed to the App's pull requests, so it no longer shows which maintainer's session did, which the Approvals rule needs. The follow-up has the hook also write the maintainer's login, which it reads with the maintainer's own `gh` before it sets `GH_TOKEN`, and the session puts it in a fixed line, `Session: <login>` with no `@`, in the body of each pull request it opens. Nothing can check that line: the session writes what it likes there, and anyone who can edit the body can change it. Like the Approvals rule, it binds by agreement.
- The installation covers only this repository. A session's git and `gh` can't reach `fidant-labs/claude-plugins`, so the pin-move check under Merging (`gh api repos/fidant-labs/claude-plugins/compare/...`) runs in a maintainer's own terminal. Agents in `fidant-labs/brand` keep their maintainer's credentials: giving them the App takes a set-up of its own there and a change to this record. Claude Code installs its plugins with its own git, outside the session's Bash, so plugin installs don't change.
- Steps that ask who is signed in, such as `gh api user`, fail in a session (Options). The skills live in `fidant-labs/claude-plugins` (0083), so such a step is replaced by a change in that repository and a pin move here. At the pin on 2026-12-04 the skills have no `gh api user` step.
- What the follow-up changes, file by file:
  - `AGENTS.md`, Merging: an agent may merge a pull request that a `maintainers` member or the App opened; the App joins the list of who pushes here, and the `if:` lists its bot user ID too; the bullet on sensitive paths says who approves the App's pull requests (Approvals above), and its "The `sensitive-paths` ruleset enforces this", which stops holding for them because GitHub accepts either maintainer's approval, says what the ruleset checks: one approval from a `maintainers` member; the production hook's bullet calls it a second layer behind `production-maintainers`, which refuses the App, while a session without a key still pushes with its maintainer's credentials.
  - `AGENTS.md`, Agent workflow: the commit-author check accepts `fidant-agent[bot]` as well as the `maintainers` logins, a pull request the App opens carries the `Session:` line above, and agents never use the Actions permission for more than reading runs and re-running failed jobs.
  - `.github/workflows/claude-review.yml`: the bot user ID joins `633855` and `12341157` in the `if:`, and `apps/e2e/src/workflows.test.ts` pins the new condition.
  - `CLAUDE.md`: the key set-up on each laptop (runbook step 2), what the SessionStart hook does, and that a laptop without a key keeps the maintainer's identity.
  - `.claude/settings.json` and `.claude/scripts/`: the hook, the token helper and the `gh` wrapper.
  - This record: Accepted, with replacements for two sentences of 0020 that stop holding for sessions with a key: "It is a guardrail, because agents push with a maintainer's credentials and the rulesets let those pushes through." and "The rulesets let an agent's push to `production` through, because agents push with a maintainer's credentials."
  - `docs/how-fidant-works.md`, "The served code" and "The people and jobs that run Fidant": whoever holds a key of the App can merge app code on the bot reviewer's approval, which `promote.yml` ships.
- The follow-up's first session tests what the docs leave open. A command that doesn't get the variables acts as the maintainer.
  - That the commands of subagents and of the Monitor tool get the variables.
  - Which `gh` commands the skills use work with an installation token, and what the long watches, `gh run watch <run id> --exit-status` and `gh pr checks <number> --watch`, do once their token expires.
  - That GitHub links the commits to `fidant-agent[bot]`, and what `gh pr view <number> --json author,commits` prints for the App as opener and as commit author. `gh` prints a bot author as `app/<login>` (`Author.MarshalJSON` in https://github.com/cli/cli/blob/trunk/api/queries_issue.go), and takes a commit author's login from GraphQL's `GitActor.user`, which is a `User` (https://docs.github.com/en/graphql/reference/git), so the opener and commit-author checks under Merging and Agent workflow may not see `fidant-agent[bot]` as such.
  - That in a session, git to `https://github.com/` fails instead of using the maintainer's SSH key when the maintainer's `url.<base>.insteadOf` or `url.<base>.pushInsteadOf` rewrites it to SSH, that no askpass program answers, that the hook writes nothing where the home directory holds a `.netrc`, `NETRC` is set, the git config sets an `http.extraHeader` or an `http.<url>.extraHeader`, or any URL in it carries a login, and that `pnpm check` passes with `GIT_ALLOW_PROTOCOL=https:file`.
- The App costs nothing on the Free plan and takes no seat on a paid one.
- To take this back, uninstall and delete the App in the organization's settings. Then `gh api 'orgs/fidant-labs/installations?per_page=100' --jq '[.installations[] | select(.app_slug == "fidant-agent")] | length'` must print `0`. Delete each laptop's key: on macOS with `security delete-generic-password -s fidant-agent -a private-key`, after which `security find-generic-password -s fidant-agent -a private-key 2>&1 >/dev/null | grep -q 'could not be found' && echo gone` must print `gone`; on Linux with `rm -r ~/.config/fidant-agent`, after which `[ -e ~/.config/fidant-agent ] || echo gone` must print `gone`. Then revert the follow-up.

## Runbook: making the App

Agents never change organization or App settings, so an organization owner runs these, outside Claude Code. Step 2 runs on each maintainer's laptop, and the others run once.

1. Make the App at https://github.com/organizations/fidant-labs/settings/apps/new: name `fidant-agent`, homepage `https://github.com/fidant-labs/fidant`, no callback URL, "Request user authorization (OAuth) during installation" off, webhook not active, the repository permissions in the table above and no other permission, installable "Only on this account". If GitHub says the name is taken, stop, because the name goes into rules: this record changes first. Install the App on `fidant-labs` with "Only select repositories" and only `fidant`. Then `gh api orgs/fidant-labs/installations --jq '.installations[] | select(.app_slug == "fidant-agent") | [.repository_selection, (.permissions | to_entries | map("\(.key)=\(.value)") | sort | join(",")), (.events | length)] | @tsv'` must print exactly one line, `selected`, `actions=write,checks=read,contents=write,metadata=read,pull_requests=write,statuses=read,workflows=write` and `0` separated by tabs. In the organization's settings, under GitHub Apps, `fidant-agent`, Configure, the repository access must list only `fidant-labs/fidant`. Step 4 checks it again with a token.
2. On each maintainer's laptop: on the App's page, under Private keys, generate a private key. The browser saves a `.pem` file; set `pem` to its path. Then store it and delete the file, which the command does only once the file holds a key and the stored key matches it. GitHub saves the key "in `PKCS#1 RSAPrivateKey` format" (the private keys page), and on 2026-12-04 `openssl pkey -noout` read such a key and refused a file without one, with LibreSSL 3.3 and OpenSSL 4.1. `fp` alone can't tell: for a file without a key it prints the digest of empty input.
   - macOS: `fp() { openssl rsa -pubout -outform DER 2>/dev/null | openssl sha256 -binary | openssl base64; } && openssl pkey -noout -in "$pem" 2>/dev/null && printf 'add-generic-password -U -s fidant-agent -a private-key -w %s\n' "$(base64 -i "$pem")" | security -i && [ "$(security find-generic-password -s fidant-agent -a private-key -w | base64 -d | fp)" = "$(fp < "$pem")" ] && rm "$pem" && echo stored` must print `stored`. `printf` is a shell builtin, so the key is in no process's command line.
   - Linux: `fp() { openssl rsa -pubout -outform DER 2>/dev/null | openssl sha256 -binary | openssl base64; } && openssl pkey -noout -in "$pem" 2>/dev/null && install -d -m 700 ~/.config/fidant-agent && install -m 600 "$pem" ~/.config/fidant-agent/private-key.pem && [ "$(fp < ~/.config/fidant-agent/private-key.pem)" = "$(fp < "$pem")" ] && rm "$pem" && echo stored` must print `stored`, and `stat -c '%a' ~/.config/fidant-agent ~/.config/fidant-agent/private-key.pem` must print `700` and `600` on two lines.
   - Then the stored key's fingerprint, which `security find-generic-password -s fidant-agent -a private-key -w | base64 -d | fp` prints on macOS and `fp < ~/.config/fidant-agent/private-key.pem` on Linux, must equal the value after `SHA256:` next to that key on the App's page, and the page must list exactly one key for each maintainer who has run this step. The fingerprint is of the public half (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps).
3. `gh api orgs/fidant-labs/installations --jq '.installations[] | select(.app_slug == "fidant-agent") | .id'` must print exactly one line, a number: the installation ID. The client ID is on the App's page.
4. The refusal test, once. Save this as a file outside any clone, fill in the client ID and the installation ID, and run it with `bash <file>`. On Linux, `key` reads the file instead: `key() { cat ~/.config/fidant-agent/private-key.pem; }`.

   ```bash
   set -uo pipefail
   client='<client ID>'
   inst='<installation ID>'
   tmp=
   key() { security find-generic-password -s fidant-agent -a private-key -w | base64 -d; }
   b64() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
   now=$(date +%s)
   h=$(printf '{"typ":"JWT","alg":"RS256"}' | b64)
   p=$(printf '{"iat":%s,"exp":%s,"iss":"%s"}' $((now - 60)) $((now + 540)) "$client" | b64)
   jwt="$h.$p.$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -sign <(key) | b64)"
   T=$(curl -q -fsS -X POST -H "Authorization: Bearer $jwt" "https://api.github.com/app/installations/$inst/access_tokens" | jq -er .token) || exit 1
   finish() {
     echo "revoked: $(curl -q -sS -o /dev/null -w '%{http_code}' -X DELETE -H "Authorization: Bearer $T" https://api.github.com/installation/token)"
     [ -z "$tmp" ] || { rm -rf "$tmp" && [ ! -e "$tmp" ] && echo 'temp: removed'; }
   }
   stop() { finish; exit 1; }
   api() { curl -q -fsS -H "Authorization: Bearer $T" "https://api.github.com/$1"; }
   echo "repos: $(api installation/repositories | jq -r '[.repositories[].full_name] | join(",")')"
   bypass=$(api repos/fidant-labs/fidant/rulesets/28080270 | jq -r .current_user_can_bypass)
   echo "bypass: $bypass"
   [ "$bypass" = never ] || stop
   tmp=$(mktemp -d) && mkdir "$tmp/home" "$tmp/repo" || stop
   g() {
     env -i PATH="$PATH" HOME="$tmp/home" T="$T" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_ALLOW_PROTOCOL=https \
       GIT_TERMINAL_PROMPT=0 GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=credential.helper \
       GIT_CONFIG_VALUE_0='!f() { test "$1" = get && echo username=x-access-token && echo "password=$T"; }; f' \
       git -C "$tmp/repo" -c user.name=probe -c user.email=probe@fidant.invalid "$@"
   }
   url=https://github.com/fidant-labs/fidant.git
   g init -q && g fetch -q --depth=1 "$url" refs/heads/production || stop
   tip=$(g rev-parse FETCH_HEAD) || stop
   probe=$(g commit-tree -p "$tip" -m 'test: agent push to production' "$tip^{tree}") || stop
   out=$(g push "$url" "$probe:refs/heads/production" 2>&1)
   printf '%s\n' "$out" | grep -q 'push declined due to repository rule violations' && echo refused || printf '%s\n' "$out"
   [ "$(g ls-remote "$url" refs/heads/production | cut -f1)" = "$tip" ] && echo 'production: unchanged'
   finish
   ```

   It must print exactly six lines: `repos: fidant-labs/fidant`, `bypass: never`, `refused`, `production: unchanged`, `revoked: 204` and `temp: removed`. Git runs only through `g`, which keeps the maintainer's credentials, git config and environment, apart from `PATH`, out of it:
   - `env -i` runs git "with exactly the environment specified by the arguments" (https://pubs.opengroup.org/onlinepubs/9799919799/utilities/env.html), so none of the maintainer's variables reaches it, such as `GIT_ASKPASS`, `SSH_ASKPASS`, `GIT_SSH_COMMAND` or `NETRC`. With no askpass program and `GIT_TERMINAL_PROMPT=0`, git can't ask for a credential the helper doesn't give.
   - `HOME` is an empty directory, so libcurl finds no `.netrc` there, whose login git would send before asking its helper. libcurl looks "in the current user's home directory" (https://curl.se/libcurl/c/CURLOPT_NETRC_FILE.html), and on 2026-12-04 git's libcurl took it from `HOME`.
   - `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL=/dev/null` skip the system and global config files (https://git-scm.com/docs/git, Environment Variables), and the repository is new, so no credential helper, `insteadOf`, `pushInsteadOf`, `http.extraHeader` or hook of the maintainer's applies. Lefthook's pre-push `pnpm check` isn't installed there. Apple's git reads `credential.helper=osxkeychain` from `/Library/Developer/CommandLineTools/usr/share/git-core/gitconfig`, which on 2026-12-04, with git 2.54, `GIT_CONFIG_NOSYSTEM=1` skipped and `GIT_CONFIG_SYSTEM=/dev/null` didn't.
   - `GIT_ALLOW_PROTOCOL=https` lets git use no transport but HTTPS, and its one credential helper answers with the App's token.

   `curl -q` reads no `.curlrc` (https://curl.se/docs/manpage.html, `-q`). The probe is an empty commit on top of `production`'s tip, and the script pushes it only after `bypass: never`. On 2026-12-04 the script ran against a local repository, with `file` in place of `https`, another branch, and `curl` and the key stubbed: it printed these six lines, and its stops at `bypass: always` and at a failed fetch printed what the bullets below say. What the lines show, and no more: `bypass: never` is GitHub's answer for this token on `production-maintainers`. `refused` shows that git's output held `push declined due to repository rule violations`, which git has shown for a ruleset's refusal; GitHub documents no wording for one. Where `refused` would be, git's own output shows any other answer. `production: unchanged` shows that `production` still points at the commit fetched before the push. Together they show that the App's push to `production` didn't land, not which rule stopped it. `revoked: 204` shows that GitHub revoked the token, and `temp: removed` that the script's directories are gone.
   - If it prints an error from `openssl`, `curl` or `jq` and no `repos:` line, it minted no token, so there is nothing to revoke. The key, the client ID or the installation ID is wrong, or the laptop's clock is wrong: check step 2's fingerprint and step 3's values, and run it again.
   - If `repos:` lists anything but `fidant-labs/fidant`, the installation reaches more than this repository. Set its repository access back as step 1 says, and run it again.
   - If it stops after `bypass:` with anything but `never`, it revokes the token and prints `revoked:` last. With nothing after `bypass:`, the request failed: run it again. With any other value, the App may be able to move `production`: suspend the installation and stop.
   - If it stops right after `bypass: never`, with an error from `mktemp`, `mkdir` or git and then `revoked:` (and `temp: removed`, unless `mktemp` was what failed), it pushed nothing: git couldn't make the repository, fetch `production` or make the probe. Fix what the error names and run it again.
   - If `production: unchanged` is missing, `git ls-remote https://github.com/fidant-labs/fidant.git refs/heads/production` prints where the branch is now. If `gh api repos/fidant-labs/fidant/commits/<sha> --jq .commit.message` prints `test: agent push to production` for that commit, the push went through and `production` holds a commit that isn't on `main`, which the release refuses. Suspend the installation at once and bring the commit onto `main` as AGENTS.md, Releasing, says. This record's Decision then doesn't hold, and nothing builds on it until a new pull request changes it. Any other commit got there another way during the run, such as through `promote.yml`: run the script again.
   - If `revoked:` shows anything but `204`, the token wasn't revoked. It was only in the script and the git it ran, and it expires within an hour of its minting.
   - If `temp: removed` is missing after a run that printed `revoked:` and whose `mktemp` succeeded, `rm` printed the path it couldn't remove: remove it by hand.
   - A run cut short, for example with Ctrl-C during the fetch or the push, prints no `revoked:`. The token then expires within an hour of its minting, and any `tmp.*` directory the run left under `${TMPDIR:-/tmp}` holds only a shallow clone of this public repository: remove it by hand.
   - Then delete the script file.
5. `gh api 'users/fidant-agent[bot]' --jq '[.login, .type, .id] | @tsv'` must print `fidant-agent[bot]`, `Bot` and a number, separated by tabs. The number is the bot user ID. Put the client ID, the installation ID and the bot user ID in a comment on FID-187, for the follow-up to commit.
