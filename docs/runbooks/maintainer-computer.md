# A maintainer's computer ran bad code

Follow these steps when a maintainer's computer ran the code of a bad commit (`malicious-commit.md`, step 0), or when you no longer trust it for another reason (`agent-app.md`, step 3 of "If a key leaks"). They end that person's AWS access in all three accounts, read what their sign-in and their GitHub token did, and say when the server's secrets can be replaced. `docs/decisions/0190-end-a-maintainers-aws-access.md` weighs the ways to do it and gives the sources. No step has run against AWS yet: an output that differs from the one given stops the runbook until a maintainer knows why, except that you never undo step 1 for that.

The exposed maintainer is the one whose computer it was. The runner is the maintainer who runs the steps: the other one, also when the exposed maintainer is the one who usually does this. After a bad commit, run steps 0 to 6 after step 0 of `malicious-commit.md` and before its step 1. Steps 0 to 2 take minutes. Don't wait for the exposed maintainer to be reachable.

## What the sign-in can reach

- Every account, as an administrator: `fidant-mgmt`, `fidant-dns` and `fidant-poc`, through the permission set's role, and both member accounts through `OrganizationAccountAccessRole` too. That includes Identity Center itself, the server's four secrets and the relay box.
- It outlives the computer. The sign-in and its credentials can be copied, and a session that is already open lives for up to 12 hours after the user is disabled. So turning the computer off, signing out and disabling the user aren't enough, and step 1 comes first.

## Steps

0. Get ready, on a computer that ran none of the code.
   - Nobody runs anything more on the exposed computer. Take it off the network and leave it as it is until step 6 is done.
   - You need `jq`, `gh` signed in as an owner of the organization, and the AWS CLI with the profiles `fidant-mgmt`, `fidant-dns` and `fidant-poc` under the SSO session `fidant` (FID-54), signed in as your own Identity Center user. You don't need `apps/infra/.env` or `pnpm install`.
   - Run every command in your own terminal, not in a Claude Code session, at the root of a clone. After a bad commit: `git fetch origin && git switch --detach "<first bad merge>^1"`, because a bad merge can change this runbook and its script. Otherwise: `git fetch origin && git switch --detach refs/remotes/origin/main`.
   - `aws sso logout; aws sso login --sso-session fidant`, then `bash docs/runbooks/maintainer-computer.sh who`. It must print `signed in as <your username>`, then one line for each user in Identity Center, with their status, and `you` at the end of your own. Note the exposed maintainer's username. A user that neither of you can explain is a finding: treat it as exposed too, and run step 1 for it as well.
   - Open the AWS console of `fidant-mgmt` from the access portal in a browser, and keep it open until step 3 has passed. It is your way back if step 1 goes wrong.
   - If you can't sign in to all three accounts, someone with the root user of the management account signs in to its console with it and, in IAM Identity Center, adds your user to the group that gives access to the accounts (Users, your user, Groups). Then start this step again.
   - If your own computer ran the code too, you can't end your own user while you are signed in as it. On a clean device, in the console of `fidant-mgmt`, as the root user or as yourself, add a new user for yourself in IAM Identity Center (Users, Add user), with another username and in that same group. Sign in as the new user, and run steps 1, 2, 4 and 6 once for each old user.

1. End the access: `bash docs/runbooks/maintainer-computer.sh end <username>`, with the exposed maintainer's username.
   - It changes nothing and says so when the username is your own, or when the three profiles aren't all your own sign-in.
   - It must print these lines, and nothing else. A user with an assignment of their own gets a line for each, `removed <username>'s own assignment of <permission set> in one account`. Each other permission set gets its own first line.

     ```
     signed in as <your username>
     denied <username> in the permission set <name>, in 3 accounts
     removed <username> from the group <group>
     revoked 0 roles in fidant-mgmt
     revoked 13 roles in fidant-poc
     revoked 13 roles in fidant-dns
     done, cut-off <time>
     ```

   - Note the group and the permission set: step 8 gives them back. The 13 are `OrganizationAccountAccessRole` and the 12 bootstrap roles that trust their own account. The number comes from the bootstrap's template and not from AWS, so treat another number as a question for step 6, not as a failure.
   - It denies the user everything in each permission set, takes away their groups and assignments, and cuts off every session, issued before a time 10 minutes ahead, of each role that a signed-in person can take. Your own sessions of the permission set go on. A deploy that runs now fails, and is run again only as `AGENTS.md` (Merging) allows.
   - A line that starts with `FAILED`, or `not done: run end again` at the end: run it again at once. It is safe to repeat, and each run moves the cut-off 10 minutes ahead of itself.
   - An `AccessDenied` in your own name means that someone has denied you. Use the console you kept open: in IAM Identity Center, under Permission sets, your permission set, Inline policy, remove the statement that names you and save, which provisions it again. If that is refused too, use the root user, as step 0 says.

2. End the portal sessions and disable the user, in the console, in this order: once a user is disabled, the console can't end their sessions any more.
   - In IAM Identity Center, Users, choose the exposed maintainer. On the Active sessions tab, select every session, choose End sessions and confirm. The tab must then show no session.
   - On the same page, under General information, choose Disable user access. Then `bash docs/runbooks/maintainer-computer.sh who` must print `DISABLED` on their line.

3. Show that you aren't locked out: `aws sso logout; aws sso login --sso-session fidant && bash docs/runbooks/maintainer-computer.sh who`. It must print the same lines as at the end of step 2. Only then close the console of step 0. If it doesn't, use that console, as the last bullet of step 1 says.

4. Check, 15 minutes after the cut-off and again at 75 minutes: `bash docs/runbooks/maintainer-computer.sh check <username>`. The last line must be `ended, <n> roles revoked, <m> minutes after the cut-off`, with nothing but `signed in as <your username>` above it, and `<n>` the sum of step 1's three numbers. Before 15 minutes it prints `too early` and the seconds left.
   - `ended` means that every permission set and role holds its deny, that IAM's policy simulator refuses the exposed maintainer and not you in all three accounts, that the user is disabled with no group and no assignment, and that the trail shows no call after the cut-off that worked, by them or by a session from before it. At 75 minutes every session taken from another role has expired as well.
   - Otherwise it prints what is wrong, and `not ended`.
     - `not denied in the permission set <name>` or `not revoked <profile> <role>`: someone made it, or changed it, after step 1. It is a finding of step 6. Run step 1 again.
     - `<username> is in a group`, `has an assignment` or `is ENABLED, not DISABLED`: run step 1 or step 2 again. If it had been done, someone undid it, which is a finding.
     - `<profile> <role>: <username> allowed, ...`: the deny isn't in that account. Run step 1 again. `<you> explicitDeny`: the policy names you too. Follow the last bullet of step 1.
     - `live`, a time, a Region, a service, a call and a name: that call worked after the cut-off, so it is a finding. When the name is the exposed maintainer's, the deny doesn't hold for their session: run `bash docs/runbooks/maintainer-computer.sh end <username> everyone`, which also cuts off every session of every permission set from before the new cut-off, yours included. When it is a role's, run step 1 again. After the new cut-off, run step 3, then this step from its start.
     - `unread`: a call to AWS failed. Run the check again.

5. Read what their GitHub token did, and undo it, before `malicious-commit.md` goes on: a widened deployment branch gives a job an AWS session after every cut-off.
   - Their `gh` token and SSH keys must be gone first (`malicious-commit.md`, step 0). They revoke them from a clean device. If they can't do that within minutes, remove them from the organization: `gh api -X DELETE orgs/fidant-labs/members/<login>`, after which `gh api --paginate 'orgs/fidant-labs/members?per_page=100' --jq '.[].login'` must no longer print their login. It takes them out of every team and ends their access to the repositories (https://docs.github.com/en/rest/orgs/members, read 2026-12-26). Step 8 gives it back.
   - What `agent-app.md` already had you do in this incident, you don't do again. Otherwise run, from its "If a key leaks", with `since` set as it says to a time no later than when the computer first ran the code:
     - step 2's list of unfinished runs, and its check that Actions is off when `malicious-commit.md` had you turn it off;
     - step 5's lists of pushes, runs and pull requests with `actor=<login>` and `--author <login>`;
     - step 6, the OIDC subject;
     - step 8's audit log search, for `actor:<login>` alone.
   - The deployment branches: `for e in app production promote tap; do echo "$e $(gh api "repos/fidant-labs/fidant/environments/$e" --jq '.deployment_branch_policy | "\(.protected_branches) \(.custom_branch_policies)"') $(gh api "repos/fidant-labs/fidant/environments/$e/deployment-branch-policies" --jq '[.branch_policies[] | "\(.name) \(.type)"] | join(",")')"; done` must print exactly these four lines. Put back a line that differs.

     ```
     app false true production branch
     production false true main branch
     promote false true main branch
     tap false true main branch
     ```

   - No other environment: `gh api 'repos/fidant-labs/fidant/environments?per_page=100' --jq '[.environments[].name] | sort | join(" ")'` must print `app production promote tap`.
   - The secrets and variables a run reads: `for e in app production promote tap; do for k in secrets variables; do gh api "repos/fidant-labs/fidant/environments/$e/$k?per_page=100" --jq ".${k}[] | \"$e $k \(.name) \(.updated_at)\"" || echo "failed: $e $k"; done; done; for k in secrets variables; do gh api "repos/fidant-labs/fidant/actions/$k?per_page=100" --jq ".${k}[] | \"repository $k \(.name) \(.updated_at)\"" || echo "failed: $k"; done`. No line may start with `failed:`, and a maintainer must explain each line whose time is after `since`. A changed `FIDANT_POC_ACCOUNT` or `FIDANT_DNS_ACCOUNT` would send a deploy to another account.
   - Who else can push or run jobs. A maintainer must explain every line that these print:
     - `gh api 'repos/fidant-labs/fidant/keys?per_page=100' --jq '.[] | [.id, .title, .read_only, .created_at] | @tsv'` must print one line, with `promote` and `false`, or nothing when `agent-app.md` had you delete it.
     - `gh api --paginate 'repos/fidant-labs/fidant/collaborators?per_page=100' --jq '.[] | [.login, .role_name] | @tsv'`, `gh api 'repos/fidant-labs/fidant/invitations?per_page=100' --jq '.[] | [.invitee.login, .permissions] | @tsv'` and `gh api 'orgs/fidant-labs/invitations?per_page=100' --jq '.[] | [.login, .email, .role] | @tsv'`.
     - `gh api repos/fidant-labs/fidant/actions/runners --jq .total_count` must print `0`, and the organization's settings, under Actions, Runners, must list no self-hosted runner.
     - `gh api 'repos/fidant-labs/fidant/hooks?per_page=100' --jq '.[] | [.id, .config.url] | @tsv'`.
     - `gh api 'repos/fidant-labs/fidant/rulesets?per_page=100' --jq '.[] | [.name, .enforcement, .updated_at] | @tsv'` must print `main`, `no-tags`, `production`, `production-maintainers` and `sensitive-paths`, each `active`, with no time after `since`.
   - Undo every line that nobody can explain, then run its command again. These lists show how things are now. The audit log has no event for a deployment branch rule, so one that was widened, used and put back shows only as a sign-in in step 6.

6. Read what the AWS sign-in did, and undo it: `bash docs/runbooks/maintainer-computer.sh read <username> <since>`, with a time such as `2026-12-21T00:00:00Z`, no later than when the computer first ran the code. The last line must be `end of the trail since <since>`. Without it, the list isn't whole. It prints usernames, so it goes in no issue, pull request or log.
   - One line per call: its time, account, Region, service, call, who made it, what it was made on and its error code, or `ok`. It covers what the exposed maintainer's sign-in changed, the roles it took and the secrets it read, the same for `OrganizationAccountAccessRole` and the bootstrap roles, every sign-in by a GitHub job, and every change in Identity Center and Organizations or by a root or IAM user, by anyone. Lines that start with `reads` count the other reads.
   - The exposed maintainer must be able to explain each of their lines, and you each of yours. Every `AssumeRoleWithWebIdentity` must belong to a run of an explained commit, in the list that step 3 of `malicious-commit.md` gives. Any other line is a finding, and so is a role taken that isn't in the lists above: read its calls as step 3 of `malicious-commit.md` reads a role's.
   - Then these four, whatever the trail shows:
     - `aws organizations list-accounts --query 'Accounts[].Status' --output json --profile fidant-mgmt | jq -c .` must print `["ACTIVE","ACTIVE","ACTIVE"]`.
     - `aws organizations list-delegated-administrators --query 'DelegatedAdministrators[].Status' --output json --profile fidant-mgmt | jq -c .` must print `[]`.
     - `aws iam get-account-summary --query 'SummaryMap.[AccountMFAEnabled, AccountAccessKeysPresent]' --output text --profile fidant-mgmt` must print `1` and `0`, separated by a tab: the root user of the management account has a second factor and no access key.
     - `for p in fidant-mgmt fidant-dns fidant-poc; do aws iam list-users --query 'Users[].UserName' --output json --profile "$p" | jq -r --arg p "$p" '.[] | "\($p) \(.)"'; done` must print `fidant-poc fidant-mail` and nothing else, and `aws iam list-access-keys --user-name fidant-mail --query 'AccessKeyMetadata[].Status' --output json --profile fidant-poc | jq -c .` must print `[]`.
   - Read the alarms' calls as step 3 of `malicious-commit.md` says ("The ways back in"), with `from` set to `<since>` in Unix time: `jq -nr --arg t <since> '$t | fromdateiso8601'` prints it. That step needs `apps/infra/.env` and the set-up in step 0 of that runbook. When a stack operation, an image push or a deploy role shows among the findings, follow the rest of that step too, its clean of the staging buckets included.
   - Undo each finding at once. Remove a user, group member, assignment or permission set in the console of IAM Identity Center. Delete an IAM user with its keys, or a role, that someone made. Run step 1 again after a finding in Identity Center or in a role's trust, because what was made there may not hold the denies. Then run step 4, and this step, again, until neither shows anything new.
   - If the sign-in reached the relay box (`GetInstanceAccessDetails` or `DownloadDefaultKeyPair` that nobody explains), replace the box as step 3 of `malicious-commit.md` says.

7. Replace the server's secrets, all four, as step 4 of `malicious-commit.md` says. Always do this: the sign-in could read them, and a task it started would leave no read in the trail. They can be replaced when all of these hold:
   - step 4 has printed `ended` at 75 minutes or later, and prints it again right before you start;
   - steps 5 and 6 leave no line that nobody can explain, and everything you undid is gone when they run again;
   - after a bad commit, also every condition in step 4 of `malicious-commit.md`: its own checks, the revert released and deployed, and the task running the image `live` names. Without a bad commit, there is no revert to wait for, and its image check and `stage check` still come first.

   You don't wait for step 8. The deny stays on while the new secrets are placed.

8. Lift the denies, and give the access back.
   - From 24 hours and 15 minutes after the cut-off, once step 4 has printed `ended` again: `bash docs/runbooks/maintainer-computer.sh lift <username>` must print a line `lifted <username> in the permission set <name>, in 3 accounts` for each permission set, `lifted the roles in <profile>` for each of the three profiles, and then `lifted`. Before that it prints `too early` and the seconds left, and changes nothing. AWS says 12 hours. The other 12 are for a console session that was made just before a role session expired (0190). Until then, run no `cdk bootstrap` in either account.
   - If it stops at `run lift again`, do that. With two exposed users, it leaves the roles until the last one is lifted.
   - Don't enable the old user again: its password and second factor may have been changed. Once the exposed maintainer has a clean computer, and has been through step 3 of "If a key leaks" in `agent-app.md` for their mail, their password manager and their GitHub account, delete the old user (Users, their user, Delete user) and add a new one with the group you noted in step 1. They then run `who`, which must print `signed in as <their username>`.
   - If you removed them from the organization in step 5, invite them again as an owner and add them to the team `maintainers`. A key for the App goes on their new computer only as "Setting up a laptop's key" in `agent-app.md` says.

## What stays exposed

- Whatever the sign-in read or copied before the denies held, and what the GitHub token read.
- What the trail doesn't log: S3 object reads and writes, Lambda invocations and anything done inside the relay box (0087, Consequences). It keeps 90 days.
- A way in that was made before `<since>`.
- The server's four secrets, until step 7.
- Everything else on that computer: other accounts, browser sessions and files. Step 3 of "If a key leaks" in `agent-app.md` goes through those.
