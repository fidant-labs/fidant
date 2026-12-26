# A maintainer's computer ran bad code

Follow these steps when a maintainer's computer ran the code of a bad commit (`malicious-commit.md`, step 0), or when you no longer trust it for another reason (`agent-app.md`, step 3 of "If a key leaks"). They end that person's AWS access in all three accounts, find what was left behind, and say when the server's secrets can be replaced. `docs/decisions/0190-end-a-maintainers-aws-access.md` has the reasons, what an attacker can still do after each step, and the sources. No step has run against AWS yet.

The exposed maintainer is the one whose computer it was. The runner is the other one, and runs every step. Their sign-in is an administrator's in every account and works from any computer, so turning theirs off ends nothing. Don't wait to reach them. Do steps 0 to 4 without a pause.

After a bad commit, come here after the first bullet of step 0 of `malicious-commit.md`. After step 4 here, go back there for the rest of its steps 0 and 1. From then on the two run side by side.

Every command below is run at the root of a clone, in your own terminal, not in a Claude Code session. `<script>` is `bash docs/runbooks/maintainer-computer.sh`. When an output isn't in this file, stop and find out why, but never undo step 2 for that.

## Steps

0. Get ready, on a computer that ran none of the code.
   - Take the exposed computer off the network. Nobody runs anything more on it. Leave it as it is until step 6 is done.
   - You need `jq`, `gh` signed in as an owner of the organization, and the AWS CLI with the profiles `fidant-mgmt`, `fidant-dns` and `fidant-poc` (FID-54). After a bad commit: `git fetch origin && git switch --detach "<first bad merge>^1"`. Otherwise: `git fetch origin && git switch --detach refs/remotes/origin/main`.
   - Sign in to the AWS console as the root user of the management account, in a private window. The account menu must say that you are the root user. Keep the window open until step 4 has passed. It is the only way back if AWS refuses you.
     - Could the exposed computer reach the root password or its mailbox, for example through a shared password manager? Then nothing below holds against the root user. Change the root password and replace its second factor now, under Security credentials, and give the mailbox a new password.
     - If you can't sign in as root, choose "Forgot password?" there, or "Troubleshoot MFA" when the second factor is what you miss. If that fails too, do step 1, then ask AWS Support for the root user. Going on without it is a choice for you both: a mistake in step 2 could then shut you out until AWS Support answers, and waiting leaves the exposed sign-in an administrator.
   - `aws sso logout; aws sso login --sso-session fidant`, then `<script> who`. It must print `signed in as <your username>`, one line per user with their status, `you` at the end of your own, and `no other way in found`. Note the exposed maintainer's username.
     - If you can't sign in to all three accounts, follow "If AWS refuses you".
     - A user that neither of you can explain is exposed too: run steps 2 and 3 for each such user, right after the first.
     - If the exposed maintainer isn't in the list, someone renamed or deleted them. The unexplained user is then the renamed one. Run step 2 for the old username as well, with `gone` after it.
     - A line that starts with `found` waits for step 5.
   - If your own computer ran the code too, you can't end the user you are signed in as. On a clean device, as root, add a new user for yourself in IAM Identity Center (Users, Add user), with another username, in the group that gives account access. Sign in as that user, and run steps 2 and 3 for each old one.

1. Take them out of GitHub: `gh api -X DELETE orgs/fidant-labs/members/<login>`. Then `gh api --paginate 'orgs/fidant-labs/members?per_page=100' --jq '.[].login'` must no longer print their login. Step 8 gives it back.
   - Then cancel what they started: run the list of unfinished runs in step 2 of `agent-app.md`, and force-cancel each run that nobody can explain, as it says. An unexplained run of `deploy-infra.yml` or `release.yml` may already hold an AWS session: also run steps 1 and 2 of `malicious-commit.md` once step 4 has passed.

2. End their AWS access: `<script> end <username>`. It must print these lines, and nothing else. There is a `denied` line for each permission set, and a `removed` line for each group and each assignment they have. A repeat has none to remove.

   ```
   signed in as <your username>
   denied <username> in the permission set <name>, in 3 accounts
   removed <username> from the group <group>
   revoked 0 roles in fidant-mgmt
   revoked 13 roles in fidant-poc
   revoked 13 roles in fidant-dns
   done, cut-off <time>
   ```

   - Note the group and the time. Another number than 13 is a question for step 5, not a failure.
   - It is safe to stop and to repeat. Each run sets a new cut-off, 10 minutes ahead. Until then a deploy fails.

   | It prints                                                    | Do this                                                                                                                                          |
   | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
   | `not done: run end again`                                    | Run it again at once.                                                                                                                            |
   | `FAILED to deny in the permission set <name>`, a second time | Follow "A permission set that fails".                                                                                                            |
   | `FAILED to revoke <profile> <role>`, a second time           | In IAM in that account, open the role and delete the inline policies that neither of you can explain, because they fill its space. Run it again. |
   | `so nothing was changed`                                     | The line says why: the username is your own, unknown or mistyped, or a call failed.                                                              |
   | `AWS refuses you`, or `AccessDenied` in every line           | Follow "If AWS refuses you".                                                                                                                     |

3. End their portal sessions, then disable them, in this order: the console can't end the sessions of a disabled user. In the console of `fidant-mgmt`, signed in as yourself, open IAM Identity Center, Users, their user.
   - Active sessions: select every session, choose End sessions and confirm. The tab must then show no session. If they are disabled already, enable them, do this, and disable them again.
   - General information: choose Disable user access.
   - Then `<script> who` must print `DISABLED` on their line, and no user that wasn't there in step 0. A new one is exposed too: run steps 2 and 3 for it now.

4. Show that you still get in: `aws sso logout; aws sso login --sso-session fidant && <script> who`. It must print the same lines as at the end of step 3. Then close the root window. Otherwise follow "If AWS refuses you" in that window.
   - After a bad commit, now do the rest of step 0 and step 1 of `malicious-commit.md`, then go on here.

5. Find the other ways in, now, and again after each check of step 6. Don't wait for the cut-off: what was planted still works.
   - **Users, keys and roles.** The last line of `<script> who` must be `no other way in found`. Bar each `found` line at once, and don't delete it before step 8:

     | It prints                                               | Do this                                                                                                                                                                                                                                          |
     | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
     | `found <profile> user <name>`                           | `aws iam attach-user-policy --user-name <name> --policy-arn arn:aws:iam::aws:policy/AWSDenyAll --profile <profile>`. It ends the user's keys, password and sessions.                                                                             |
     | `found <profile> role <name>, which trusts <principal>` | A role that nobody made: `aws iam attach-role-policy --role-name <name> --policy-arn arn:aws:iam::aws:policy/AWSDenyAll --profile <profile>`. A role of ours: put its trust policy back in IAM.                                                  |
     | `found fidant-mgmt account access manager, which is on` | We don't use it. In IAM in `fidant-mgmt`, under Account access manager, remove every assignment and turn it off, then run `aws organizations disable-aws-service-access --service-principal account-access.amazonaws.com --profile fidant-mgmt`. |

     Then run step 2 again, for the exposed maintainer, and `who`. If AWS refuses to attach the policy because there are too many, detach one in IAM first.

   - **What the AWS sign-ins did.** `<script> read <since>`, with a time such as `2026-12-21T00:00:00Z`, no later than when the computer first ran the code. The last line must be `end of the trail since <since>`; without it the list isn't whole. It prints usernames, so it goes in no issue, pull request or log. Each line is a call: its time, account, Region, service, name, who made it, on what, and its error or `ok`. `reads` and `your cut-offs` only count. The exposed maintainer must be able to explain each of their lines, and you each of yours. Undo any other line at once:

     | An unexplained                                         | Do this                                                                                                                                         |
     | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
     | Identity Center user                                   | Steps 2 and 3 for that user. Don't delete it before step 8: a deleted user's sessions go on.                                                    |
     | group, assignment or permission set                    | Remove it in the console, then step 2 again.                                                                                                    |
     | IAM user, key or role, or a change to one              | As in the table above, or set it back. Then step 2 again.                                                                                       |
     | `AssumeRoleWithWebIdentity`: a sign-in by a GitHub job | Steps 1 and 2 of `malicious-commit.md`: `end` doesn't cut off the two GitHub roles. The runs it must belong to are in the list in step 3 there. |
     | stack operation, image push or call by a `cdk-` role   | Step 3 of `malicious-commit.md`, its clean of the staging buckets included.                                                                     |
     | `GetInstanceAccessDetails` or `DownloadDefaultKeyPair` | Replace the relay box as step 3 of `malicious-commit.md` says.                                                                                  |
     | call by the root user, or `AssumeRoot`                 | As root, change the password and the second factor, and delete its access keys.                                                                 |

   - **The accounts.** `aws organizations list-accounts --query 'Accounts[].State' --output json --profile fidant-mgmt | jq -c .` must print `["ACTIVE","ACTIVE","ACTIVE"]`. `aws organizations list-delegated-administrators --query 'DelegatedAdministrators[].Id' --output json --profile fidant-mgmt | jq -c .` must print `[]`. `aws iam get-account-summary --query 'SummaryMap.[AccountMFAEnabled, AccountAccessKeysPresent]' --output json --profile fidant-mgmt | jq -c .` must print `[1,0]`: the root user has a second factor and no access key.
   - **The alarms.** Read their calls as step 3 of `malicious-commit.md` says ("The ways back in"), after the set-up in its step 0. `jq -nr --arg t <since> '$t | fromdateiso8601'` prints the value for `from`.
   - **GitHub.** What `agent-app.md` already had you do in this incident, you don't do again. Otherwise, with its `since` set to the same time, do these parts of its "If a key leaks" for the exposed maintainer's login: in step 3, the bullet on Apps and the tap, which an owner can push to, and the bullet on what was done in their name, which checks the deployment branches; then steps 6 and 8. After that a maintainer must explain every line of these, and you undo the others and run the command again:
     - `gh api 'repos/fidant-labs/fidant/environments?per_page=100' --jq '[.environments[].name] | sort | join(" ")'` must print `app production promote tap`.
     - `for e in app production promote tap; do for k in secrets variables; do gh api "repos/fidant-labs/fidant/environments/$e/$k?per_page=100" --jq ".${k}[] | \"$e $k \(.name) \(.updated_at)\"" || echo "failed: $e $k"; done; done; for k in secrets variables; do gh api "repos/fidant-labs/fidant/actions/$k?per_page=100" --jq ".${k}[] | \"repository $k \(.name) \(.updated_at)\"" || echo "failed: $k"; done` must print no line that starts with `failed:`. Explain each line whose time is after `since`: a changed `FIDANT_POC_ACCOUNT` or `FIDANT_DNS_ACCOUNT` sends a deploy to another account.
     - `gh api 'repos/fidant-labs/fidant/keys?per_page=100' --jq '.[] | [.id, .title, .read_only, .created_at] | @tsv'` must print one line, with `promote` and `false`, or nothing when `agent-app.md` had you delete it.
     - `gh api --paginate 'repos/fidant-labs/fidant/collaborators?per_page=100' --jq '.[] | [.login, .role_name] | @tsv'`, `gh api 'repos/fidant-labs/fidant/invitations?per_page=100' --jq '.[] | [.invitee.login, .permissions] | @tsv'` and `gh api 'orgs/fidant-labs/invitations?per_page=100' --jq '.[] | [.login, .email, .role] | @tsv'`.
     - `gh api repos/fidant-labs/fidant/actions/runners --jq .total_count` must print `0`, and the organization's settings, under Actions, Runners, must list no self-hosted runner.
     - `gh api 'repos/fidant-labs/fidant/hooks?per_page=100' --jq '.[] | [.id, .config.url] | @tsv'`.
     - `gh api 'repos/fidant-labs/fidant/rulesets?per_page=100' --jq '.[] | [.name, .enforcement, .updated_at] | @tsv'` must print `main`, `no-tags`, `production`, `production-maintainers` and `sensitive-paths`, each `active`, with no time after `since`.

6. Check, 15 minutes after the newest cut-off and again at 75: `<script> check <username>`. It covers every user that step 2 denied. It must print `ended, <n> roles revoked, <m> minutes after the cut-off`, with only `signed in as <your username>` above it, and `<n>` the sum of step 2's three numbers. Then do step 5 again. Otherwise it prints `not ended`, and:

   | It prints                                                                      | Do this                                                                                                                                                                                                                      |
   | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `too early`                                                                    | Wait the seconds it says.                                                                                                                                                                                                    |
   | `unread`                                                                       | A call to AWS failed, and nothing is known. Run it again.                                                                                                                                                                    |
   | `trail late`                                                                   | Run it again in 5 minutes. After three times, look at the trail `fidant-watch` in CloudTrail: someone may have changed it.                                                                                                   |
   | `the trail fidant-watch is off`                                                | `aws cloudtrail start-logging --name fidant-watch --profile fidant-mgmt --region eu-north-1`. What was done while it was off is in no list: read Event history in each account and Region.                                   |
   | `not denied`, `not revoked`, `allowed`, `is in a group` or `has an assignment` | Someone made or changed it after step 2. Run step 2 again, and find the call in step 5.                                                                                                                                      |
   | `is ENABLED, not DISABLED`                                                     | Step 3.                                                                                                                                                                                                                      |
   | `found`                                                                        | The first table of step 5.                                                                                                                                                                                                   |
   | `<profile> <role>: you explicitDeny`                                           | Follow "If AWS refuses you" before you sign out.                                                                                                                                                                             |
   | `live` and a call, by the exposed maintainer                                   | From `sso.amazonaws.com`: step 3, then step 2. From any other service, the deny doesn't hold for them: `<script> end <username> everyone`. It cuts you off too, last of all. Wait for the cut-off it prints, then do step 4. |
   | `live`, by a name that `who` doesn't list                                      | `<script> end <that name> gone`: a renamed or deleted user's session.                                                                                                                                                        |
   | `live`, by `cdk-<...>-cfn-exec-role-<...>`                                     | A stack operation goes on. Cancel it and revoke the role as step 3 of `malicious-commit.md` says. Then step 2.                                                                                                               |
   | `live`, by any other role or `IAMUser`                                         | Step 5's first table for a user. Then step 2.                                                                                                                                                                                |

   The same `live` line comes back until step 2 has set a newer cut-off, and each new cut-off starts this step again.

7. Replace the server's secrets, all four, as step 4 of `malicious-commit.md` says. Always do this: the sign-in could read them, and not every way to read them shows in the trail. Start when all of these hold:
   - step 6 has printed `ended` at 75 minutes or later, and prints it again right before you start;
   - step 5, run after that, shows no line that nobody can explain;
   - after a bad commit, also what step 4 of `malicious-commit.md` lists. Without one there is no revert to wait for, and its image check and `stage check` still come first.

   The deny stays on while you place them. You don't wait for step 8.

8. Lift the denies, and give the access back.
   - From 24 hours and 15 minutes after the newest cut-off, once step 6 has printed `ended` again: `<script> lift`. It must print `lifted the permission set <name>, in 3 accounts` for each permission set, `lifted the roles in <profile>` for each profile, and `lifted`. It lifts every denied user at once. Until then it prints `too early`, and nobody runs `cdk bootstrap` in either account.
     - `run lift again`: do that.
     - `not lifted`: the lines above it say which user is enabled or has a group again. That is a finding: go back to step 2.
   - If you set aside an inline policy in "A permission set that fails", put it back once you have read it.
   - Now delete what you barred: the planted users and roles, and the old Identity Center users. Don't enable an old user again: its password and second factor may have been changed. Once the exposed maintainer has a clean computer, and has done step 3 of "If a key leaks" in `agent-app.md` for their mail, password manager and GitHub account, add a new user for them, in the group you noted. Their `<script> who` must print `signed in as <their username>`.
   - Invite them to the GitHub organization again as an owner, and add them to the team `maintainers`. A key for the App goes on their new computer only as "Setting up a laptop's key" in `agent-app.md` says.

## If AWS refuses you

- After `end <username> everyone`: wait for the cut-off it printed, then `aws sso logout; aws sso login --sso-session fidant`.
- Otherwise sign out and in the same way once. If you are still refused, someone or something denied you. A console window of your own doesn't help, because it is a session of the same role. Use the root window of step 0. In IAM Identity Center:
  - Users, your user: it must be enabled and in the group that gives account access.
  - Permission sets, yours: do "A permission set that fails".

  Sign in again, and `<script> who` must print your line. Then run step 2 again, because this removed its denies.

## A permission set that fails

A policy that is too large, missing in an account or meant to shut you out blocks step 2. In the console of `fidant-mgmt`, IAM Identity Center, Permission sets, the one that `end` named, in this order:

1. Attach `AdministratorAccess` if it is your own permission set and doesn't have it. Detach every other policy, and remove the permissions boundary.
2. Copy the inline policy to a file, then delete it.
3. Run step 2 again.

## What stays exposed

- What the sign-in and the GitHub token read or copied before steps 1 and 2.
- What the trail doesn't log: S3 object reads and writes, Lambda invocations and anything done inside the relay box (0087, Consequences). It keeps 90 days.
- A way in that was made before `<since>`, unless `who` finds it.
- The server's four secrets, until step 7.
- Everything else on that computer: other accounts, browser sessions and files. Step 3 of "If a key leaks" in `agent-app.md` goes through those.
