# A maintainer's computer ran bad code

Follow these steps when a maintainer's computer ran the code of a bad commit (`malicious-commit.md`, step 0), or when you no longer trust it for another reason (`agent-app.md`, step 3 of "If a key leaks"). They end that person's AWS access in all three accounts, find what was left behind, and say when the server's secrets can be replaced. `docs/decisions/0190-end-a-maintainers-aws-access.md` has the reasons, what an attacker can still do after each step, and the sources. No step has run against AWS yet.

The exposed maintainer is the one whose computer it was. The runner is the other one, and runs every step. Their sign-in is an administrator's in every account and works from any computer, so turning theirs off ends nothing. Don't wait to reach them. Do steps 0 to 4 without a pause.

After a bad commit, come here after the first bullet of step 0 of `malicious-commit.md`. After step 4 here, go back there for the rest of its steps 0 and 1. From then on the two run side by side.

Every command below is run at the root of a clone, in your own terminal, not in a Claude Code session. `<script>` is `bash docs/runbooks/maintainer-computer.sh`. `<since>` is a time such as `2026-12-21T00:00:00Z`, no later than when the computer first ran the code. Put a username in single quotes when it holds more than letters, digits and `_+=,.@-`. When an output isn't in this file, stop and find out why, but never undo step 2 for that.

## Steps

0. Get ready, on a computer that ran none of the code.
   - Take the exposed computer off the network. Nobody runs anything more on it. Leave it as it is until step 6 is done.
   - You need `jq`, `gh` signed in as an owner of the organization, and the AWS CLI with the profiles `fidant-mgmt`, `fidant-dns` and `fidant-poc` (FID-54). Read this file, and run its script, from a commit that the exposed computer can't have changed:
     - After a bad commit: `git fetch origin && git switch --detach "<first bad merge>^1"`.
     - Otherwise the last commit from before `<since>`. `gh api --paginate 'repos/fidant-labs/fidant/activity?ref=refs/heads/main&per_page=100' --jq '.[] | select(.timestamp < "<since>") | "\(.timestamp) \(.after)"' | sort | tail -n 1` prints when it reached `main`, by GitHub's clock, and its sha. Then `git fetch origin && git switch --detach <sha>`.
     - To use a newer commit, for example because that one doesn't have the script yet, first read every line of `git log -p <sha>..<newer sha> -- docs/runbooks/maintainer-computer.md docs/runbooks/maintainer-computer.sh`. You must be able to explain each change.
   - Sign in to the AWS console as the root user of the management account, in a private window. The account menu must say that you are the root user. Keep the window open until step 4 has passed. The root user is the only way back if AWS refuses you.
     - Could the exposed computer reach the root password or its mailbox, for example through a shared password manager? Then nothing below holds against the root user. Change the root password and replace its second factor now, under Security credentials, and give the mailbox a new password.
     - If you can't sign in as root, choose "Forgot password?" there, or "Troubleshoot MFA" when the second factor is what you miss. If that fails too, do step 1, then ask AWS Support for the root user. Going on without it is a choice for you both: a mistake in step 2 could then shut you out until AWS Support answers, and waiting leaves the exposed sign-in an administrator.
   - `aws sso logout; aws sso login --sso-session fidant`, then `<script> who`. It must print `signed in as <your username>`, one line per user with their status, `you` at the end of your own, and `no way in found among the IAM users, the roles and account access manager; nothing else was looked at`. Note the exposed maintainer's username, and keep the list of users: you compare it in steps 3 and 4.
     - If you can't sign in to all three accounts, follow "If AWS refuses you".
     - A user that neither of you can explain is exposed too: run steps 2 and 3 for each such user, right after the first.
     - If the exposed maintainer isn't in the list, someone renamed or deleted them. The unexplained user is then the renamed one. Run step 2 for the old username as well, with `gone` after it.
     - A line that starts with `found` waits for step 5.
   - If your own computer ran the code too, or someone else signs in as you (step 3 or 5), you can't end the user you are signed in as. On a clean device, as root, add a new user for yourself in IAM Identity Center (Users, Add user), with another username, in the group that gives account access. Sign in as that user, and run steps 2 and 3 for each old one.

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
   - For a username that a policy would read as a pattern, such as `evil!*`, it first prints `the policy can't hold the name <username>, so only the user ID denies it`. Nobody has tried whether the user ID alone is enough. If step 6 lists a `live` call of theirs, it isn't: use `everyone`, as that table says.
   - "Fidant AWS Identity Center changed" (`docs/decisions/0193-watch-identity-center.md`) emails about this step, and about your work in steps 3, 5 and 8. An alarm emails only when its state changes, so while your own changes keep it in ALARM, someone else's change sends nothing. Take no comfort from a quiet mailbox: the lists of users and `<script> read` show those changes.

   | It prints                                                                 | Do this                                                                                                                                                                                                       |
   | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `not done: run end again`                                                 | Run it again at once.                                                                                                                                                                                         |
   | `FAILED to deny in the permission set <name>`, a second time              | Follow "A permission set that fails".                                                                                                                                                                         |
   | `the permission set <name> went no further than <profile>`, a second time | The line says why: the policy could shut you out, or AWS's simulator doesn't confirm that it refuses them. It stays out of the management account until that is solved. Follow "A permission set that fails". |
   | `FAILED to revoke <profile> <role>`, a second time                        | In IAM in that account, open the role and delete the inline policies that neither of you can explain, because they fill its space. Run it again.                                                              |
   | `so nothing was changed`                                                  | The line says why: the username is your own, unknown or mistyped, or a call failed.                                                                                                                           |
   | `AWS refuses you`, or `AccessDenied` in every line                        | Follow "If AWS refuses you".                                                                                                                                                                                  |

3. End their portal sessions, then disable them, in this order: the console can't end the sessions of a disabled user. In the console of `fidant-mgmt`, signed in as yourself, open IAM Identity Center, Users, their user.
   - Active sessions: select every session, choose End sessions and confirm. The tab must then show no session. If they are disabled already, enable them, do this, and disable them again.
   - General information: choose Disable user access.
   - Now your own user, because an administrator could sign in as you. MFA devices must list only devices that you hold. If it lists another, or your password has stopped working, someone else can be you: do what the last bullet of step 0 says, now. Under Active sessions, end every session. Step 4 signs you in again.
   - Then `<script> who` must print `DISABLED` on their line, and no user that wasn't there in step 0. A new one is exposed too: run steps 2 and 3 for it now.

4. Show that you still get in: `aws sso logout; aws sso login --sso-session fidant && <script> who`. Compare its list of users with step 0's and step 3's: until step 2 was done, the attacker could still add one. A new user is exposed too: steps 2 and 3 for it, then this step again. When the list is the same, close the root window. If you don't get in, follow "If AWS refuses you" in that window.
   - After a bad commit, now do the rest of step 0 and step 1 of `malicious-commit.md`, then go on here.

5. Find the other ways in, now, and again after each check of step 6. Don't wait for the cut-off: what was planted still works.
   - **Users, keys and roles.** `<script> who` must print the users you know, and as its last line `no way in found among the IAM users, the roles and account access manager; nothing else was looked at`. Do this at once for each `found` line, and delete nothing before step 8:

     | It prints                                                                           | Do this                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
     | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
     | `found <profile> user <name>`                                                       | `aws iam attach-user-policy --user-name <name> --policy-arn arn:aws:iam::aws:policy/AWSDenyAll --profile <profile>`. It ends the user's keys, password and sessions.                                                                                                                                                                                                                                                                                                                   |
     | `found <profile> role <name>, which trusts <principal>`, or `which can give access` | First cut the role off by name: `<script> cut <profile> <name>` must print `revoked <profile> <name>, cut-off <time>`. A session that someone already has outlives any change to the trust, and only this ends it. Then, for a role that nobody made: `aws iam attach-role-policy --role-name <name> --policy-arn arn:aws:iam::aws:policy/AWSDenyAll --profile <profile>`. For a role of ours: put its trust and its policies back in IAM, as its stack in `apps/infra/src/` has them. |
     | `found fidant-mgmt account access manager, which is on`                             | We don't use it. In IAM in `fidant-mgmt`, under Account access manager, remove every assignment and turn it off, then run `aws organizations disable-aws-service-access --service-principal account-access.amazonaws.com --profile fidant-mgmt`.                                                                                                                                                                                                                                       |

     Then run step 2 again, for the exposed maintainer, and `who`. That gives every role you cut off the new cut-off too, and step 6 checks those roles, whatever their trust says by then. If AWS refuses to attach the policy because there are too many, detach one in IAM first.

     `who` compares each role with the shapes that ours have: the CDK bootstraps', the two GitHub roles with their exact conditions, and `OrganizationAccountAccessRole`. For a role that Lambda, ECS or CloudTrail uses it asks whether the role may add users, keys, policies, members or assignments, or take any role. It doesn't see planted code in a function or an image, a right that names one role or group only, or a bucket, key or queue opened to someone outside. The next two bullets are how you find those.

     A service that runs as a role you cut off, such as the function behind `relay-cap`, fails until AWS gives it new credentials. A `cdk-<...>-cfn-exec-role-<...>` is cut off only while no stack in its account is mid-operation, and the same goes for each later run of step 2: step 3 of `malicious-commit.md` says how to see that.

   - **What the AWS sign-ins did.** `<script> read <since>`. The last line must be `end of the trail since <since>`; without it the list isn't whole. It prints usernames, so it goes in no issue, pull request or log. Each line is a call: its time, account, Region, service, name, who made it, on what, and its error or `ok`. `reads`, `your cut-offs` and `by stacks` only count. `by stacks` is what CloudFormation did with an execution role: the call that started each stack operation has its own line. It has the calls of people, of IAM users and of every role that step 2 cuts off, not those of our own functions and tasks. The exposed maintainer must be able to explain each of their lines, and you each of yours, one by one: someone who signed in as you looks like you here. Undo any other line at once:

     | An unexplained                                           | Do this                                                                                                                                         |
     | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
     | Identity Center user                                     | Steps 2 and 3 for that user. Don't delete it before step 8: a deleted user's sessions go on.                                                    |
     | group, assignment or permission set                      | Remove it in the console, then step 2 again.                                                                                                    |
     | sign-in or call by your own user                         | Someone else is signed in as you: do what the last bullet of step 0 says, for your own user.                                                    |
     | change to an organization policy, such as `DetachPolicy` | Put it back by hand from `fidant-mgmt`. For `fidant-identity-perimeter`, see "The accounts" below.                                              |
     | change to a role, even one that was set back             | Cut the role off by name, then the rest of its row in the table above. Then step 2 again.                                                       |
     | IAM user, key or role, or another change to one          | As in the table above, or set it back. Then step 2 again.                                                                                       |
     | `AssumeRoleWithWebIdentity`: a sign-in by a GitHub job   | Steps 1 and 2 of `malicious-commit.md`: `end` doesn't cut off the two GitHub roles. The runs it must belong to are in the list in step 3 there. |
     | stack operation, image push or call by a `cdk-` role     | Step 3 of `malicious-commit.md`, its clean of the staging buckets included.                                                                     |
     | `GetInstanceAccessDetails` or `DownloadDefaultKeyPair`   | Replace the relay box as step 3 of `malicious-commit.md` says. For a snapshot or another copy, also run `relay-box-copies.md`.                  |
     | call by the root user, or `AssumeRoot`                   | As root, change the password and the second factor, and delete its access keys.                                                                 |

   - **The accounts.** `aws organizations list-accounts --query 'Accounts[].State' --output json --profile fidant-mgmt | jq -c .` must print `["ACTIVE","ACTIVE","ACTIVE"]`. `aws organizations list-delegated-administrators --query 'DelegatedAdministrators[].Id' --output json --profile fidant-mgmt | jq -c .` must print `[]`. `aws iam get-account-summary --query 'SummaryMap.[AccountMFAEnabled, AccountAccessKeysPresent]' --output json --profile fidant-mgmt | jq -c .` must print `[1,0]`: the root user has a second factor and no access key.
     - The root users of the other two: `for p in fidant-dns fidant-poc; do aws iam get-account-summary --query SummaryMap.AccountAccessKeysPresent --output text --profile "$p"; done` must print `0` twice.
     - `aws organizations list-accounts --query 'Accounts[].Email' --output text --profile fidant-mgmt` must print the three addresses that you both know, in mailboxes that only you two can open. Whoever reads such a mailbox can set a new root password. Put the output in no issue, pull request or log.
     - The organization's policy must be attached to both: `for p in fidant-dns fidant-poc; do a=$(aws sts get-caller-identity --query Account --output text --profile "$p" --region eu-north-1) && aws organizations list-policies-for-target --target-id "$a" --filter RESOURCE_CONTROL_POLICY --query 'Policies[].Name' --output json --profile fidant-mgmt | jq -c sort; done` must print `["RCPFullAWSAccess","fidant-identity-perimeter"]` twice.
     - And it must be unchanged. From the checkout of step 0, with `apps/infra/.env` copied in from a computer that ran none of the code: `pnpm install --frozen-lockfile && pnpm --filter @fidant/infra cdk synth FidantOrg --quiet --profile fidant-mgmt`. Then `i=$(aws organizations list-policies --filter RESOURCE_CONTROL_POLICY --query "Policies[?Name=='fidant-identity-perimeter'].Id" --output text --profile fidant-mgmt) && l=$(aws organizations describe-policy --policy-id "$i" --query Policy.Content --output text --profile fidant-mgmt | jq -cS .) && [ -n "$l" ] && [ "$l" = "$(jq -cS .Resources.IdentityPerimeter.Properties.Content apps/infra/cdk.out/FidantOrg.template.json)" ] && echo unchanged` must print `unchanged`.
     - Without that policy, a bucket or secret that someone opened can be read from outside. Put it back as `fidant-org.md` says, from that checkout.
   - **The alarms.** Read their calls as step 3 of `malicious-commit.md` says ("The ways back in"), after the set-up in its step 0. "Fidant AWS Identity Center changed" lists your own steps too, by your username. `jq -nr --arg t <since> '$t | fromdateiso8601'` prints the value for `from`.
   - **GitHub.** What `agent-app.md` already had you do in this incident, you don't do again. Otherwise, with its `since` set to the same time, do these parts of its "If a key leaks" for the exposed maintainer's login: in step 3, the bullet on Apps and the tap, which an owner can push to, and the bullet on what was done in their name, which checks the deployment branches; then steps 6 and 8. After that a maintainer must explain every line of these, and you undo the others and run the command again:
     - `gh api 'repos/fidant-labs/fidant/environments?per_page=100' --jq '[.environments[].name] | sort | join(" ")'` must print `app production promote tap`.
     - `for e in app production promote tap; do for k in secrets variables; do gh api "repos/fidant-labs/fidant/environments/$e/$k?per_page=100" --jq ".${k}[] | \"$e $k \(.name) \(.updated_at)\"" || echo "failed: $e $k"; done; done; for k in secrets variables; do gh api "repos/fidant-labs/fidant/actions/$k?per_page=100" --jq ".${k}[] | \"repository $k \(.name) \(.updated_at)\"" || echo "failed: $k"; done` must print no line that starts with `failed:`. Explain each line whose time is after `since`: a changed `FIDANT_POC_ACCOUNT` or `FIDANT_DNS_ACCOUNT` sends a deploy to another account.
     - `gh api 'repos/fidant-labs/fidant/keys?per_page=100' --jq '.[] | [.id, .title, .read_only, .created_at] | @tsv'` must print one line, with `promote` and `false`, or nothing when `agent-app.md` had you delete it.
     - `gh api --paginate 'repos/fidant-labs/fidant/collaborators?per_page=100' --jq '.[] | [.login, .role_name] | @tsv'`, `gh api 'repos/fidant-labs/fidant/invitations?per_page=100' --jq '.[] | [.invitee.login, .permissions] | @tsv'` and `gh api 'orgs/fidant-labs/invitations?per_page=100' --jq '.[] | [.login, .email, .role] | @tsv'`.
     - `gh api repos/fidant-labs/fidant/actions/runners --jq .total_count` must print `0`, and the organization's settings, under Actions, Runners, must list no self-hosted runner.
     - `gh api 'repos/fidant-labs/fidant/hooks?per_page=100' --jq '.[] | [.id, .config.url] | @tsv'`.
     - `gh api 'repos/fidant-labs/fidant/rulesets?per_page=100' --jq '.[] | [.name, .enforcement, .updated_at] | @tsv'` must print `main`, `no-tags`, `production`, `production-maintainers` and `sensitive-paths`, each `active`, with no time after `since`.

6. Check, 15 minutes after the newest cut-off and again at 75: `<script> check <username>`. It covers every user that step 2 denied. It must print `ended, <n> roles revoked, <m> minutes after the cut-off`, with `<n>` the sum of step 2's three numbers. Above it there may only be `signed in as <your username>` and `other user: <username>, <status>`, one line for each user that isn't you and that step 2 didn't deny. `check` doesn't judge those. A user that you don't both know can still sign in, and `ended` says nothing about them: steps 2 and 3 for it, and this step again. Then do step 5 again. Otherwise it prints `not ended`, and:

   | It prints                                                                      | Do this                                                                                                                                                                                                                                                                                                                    |
   | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `too early`                                                                    | Wait the seconds it says.                                                                                                                                                                                                                                                                                                  |
   | `unread`                                                                       | A call to AWS failed, and nothing is known. Run it again. If only `groups of <username> unread` stays, AWS may not list a disabled user's groups, and `ended` can't come: look at the groups in the console. When there are none and no other line is left, take it as ended. In step 8, delete that user before the lift. |
   | `trail late`                                                                   | Run it again in 5 minutes. After three times, look at the trail `fidant-watch` in CloudTrail: someone may have changed it.                                                                                                                                                                                                 |
   | `the trail fidant-watch is off`                                                | `aws cloudtrail start-logging --name fidant-watch --profile fidant-mgmt --region eu-north-1`. What was done while it was off is in no list: read Event history in each account and Region.                                                                                                                                 |
   | `no cut-off`                                                                   | Step 2 hasn't put a deny, or someone took it away. Run step 2 again.                                                                                                                                                                                                                                                       |
   | `not denied`, `not revoked`, `allowed`, `is in a group` or `has an assignment` | Someone made or changed it after step 2, or you cut the role off by name since. Run step 2 again, and find the call in step 5.                                                                                                                                                                                             |
   | `is ENABLED, not DISABLED`                                                     | Step 3.                                                                                                                                                                                                                                                                                                                    |
   | `found`                                                                        | The first table of step 5.                                                                                                                                                                                                                                                                                                 |
   | `<profile> <role>: you explicitDeny`                                           | Follow "If AWS refuses you" before you sign out.                                                                                                                                                                                                                                                                           |
   | `live` and a call, by the exposed maintainer                                   | From `sso.amazonaws.com`: step 3, then step 2. From any other service, the deny doesn't hold for them: `<script> end <username> everyone`. It cuts you off too, last of all. Wait for the cut-off it prints, then do step 4.                                                                                               |
   | `live`, by a name that `who` doesn't list                                      | `<script> end <that name> gone`: a renamed or deleted user's session.                                                                                                                                                                                                                                                      |
   | `live`, by `cdk-<...>-cfn-exec-role-<...>`                                     | A stack operation goes on. Cancel it and revoke the role as step 3 of `malicious-commit.md` says. Then step 2.                                                                                                                                                                                                             |
   | `live`, by any other role or `IAMUser`                                         | Step 5's first table for a user. Then step 2.                                                                                                                                                                                                                                                                              |

   The same `live` line comes back until step 2 has set a newer cut-off, and each new cut-off starts this step again.

7. Replace the server's secrets, all four, as step 4 of `malicious-commit.md` says. Always do this: the sign-in could read them, and not every way to read them shows in the trail. Start when all of these hold:
   - step 6 has printed `ended` at 75 minutes or later, and prints it again right before you start;
   - step 5, run after that, shows no line that nobody can explain;
   - after a bad commit, also what step 4 of `malicious-commit.md` lists. Without one there is no revert to wait for, and its image check and `stage check` still come first.

   The deny stays on while you place them. You don't wait for step 8.

8. Lift the denies, and give the access back.
   - From 24 hours and 15 minutes after the newest cut-off, once step 6 has printed `ended` again: `<script> lift`. It must print `lifted the permission set <name>, in 3 accounts` for each permission set, `lifted the roles in <profile>` for each profile, and `lifted`. It lifts every denied user at once. Until then it prints `too early`, and nobody runs `cdk bootstrap` in either account.
     - `run lift again`: do that.
     - `someone changed the cut-off`, or a wait of more than 87,900 seconds: that is a finding. Run step 2 again, which starts the 24 hours again, and find the call in step 5.
     - `not lifted`: the lines above it say which user is enabled or has a group again. That is a finding: go back to step 2.
   - If you set aside an inline policy in "A permission set that fails", put it back once you have read it.
   - Now delete what you barred: the planted roles and the old Identity Center users. A planted IAM user stays until 36 hours after you attached `AWSDenyAll` to it: that is how long its sessions can last, and no page says that deleting the user ends them. Don't enable an old user again: its password and second factor may have been changed. Once the exposed maintainer has a clean computer, and has done step 3 of "If a key leaks" in `agent-app.md` for their mail, password manager and GitHub account, add a new user for them, in the group you noted. Their `<script> who` must print `signed in as <their username>`.
   - Invite them to the GitHub organization again as an owner, and add them to the team `maintainers`. A key for the App goes on their new computer only as "Setting up a laptop's key" in `agent-app.md` says.

## If AWS refuses you

- After `end <username> everyone`: wait for the cut-off it printed, then `aws sso logout; aws sso login --sso-session fidant`.
- Otherwise sign out and in the same way once. If you are still refused, someone or something denied you. A console window of your own doesn't help, because it is a session of the same role. Use the root window of step 0, or sign in as the root user again if you have closed it. In IAM Identity Center:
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
- What `who` doesn't look at (step 5), if nobody recognizes the call that made it.
- The server's four secrets, until step 7.
- Everything else on that computer: other accounts, browser sessions and files. Step 3 of "If a key leaks" in `agent-app.md` goes through those.
