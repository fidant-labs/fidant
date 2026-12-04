# 0088: Agents act on GitHub as a GitHub App

- Status: Proposed
- Date: 2026-12-04
- Linear: FID-187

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

### A GitHub App

An App owned by the `fidant-labs` organization and installed on this repository only. A session signs a JSON Web Token with the App's private key and trades it for an installation access token.

- For: "The installation access token will expire after 1 hour" (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app). A copied token works for at most an hour.
- For: its permissions are set per scope when it is registered and per repository when it is installed, and each token request can narrow both (same page).
- For: it is not an account. There is no second factor to hold and no person who owns it, and "unlike a user, a GitHub App does not consume a GitHub seat" (https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/deciding-when-to-build-a-github-app). It is not an organization member, so no team can hold it.
- For: "API requests made by an app installation are attributed to the app" (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation), and GitHub shows its login with `[bot]`.
- For: an App can have "up to 25 private keys" (https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps), so each laptop holds its own, and one is deleted without touching the other.
- Against: the private key is a long-lived secret on each laptop, as the machine user's token is: whoever copies it mints tokens until the key is deleted.
- Against: each session mints its tokens and refreshes them, through code we keep. Git must use HTTPS, since an App has no SSH key.
- Against: `GET /user` is not among the endpoints an installation token can use (https://docs.github.com/en/rest/authentication/endpoints-available-for-github-app-installation-access-tokens), so a step that asks who is signed in, such as `gh api user`, fails.

### Who approves an agent's pull request on sensitive paths

With either identity, a maintainer is no longer the author of an agent's pull request, so GitHub lets any maintainer approve it, the one whose session opened it included.

- Any maintainer, the one whose session opened it included, as FID-187 proposes. For: no admin bypass and no wait for the other maintainer. Against: one maintainer and their own session can then change workflows, infra, `apps/server/relays.json` and `AGENTS.md`, and `deploy-infra.yml` and `promote.yml` ship the change at the merge.
- The other maintainer, as AGENTS.md says today. For: two people read every sensitive change, as now. Against: GitHub enforces only "a member of `maintainers`", so the rule binds the maintainers by agreement. A sensitive change still waits for the other maintainer.
