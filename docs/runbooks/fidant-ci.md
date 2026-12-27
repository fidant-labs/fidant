# Deploying FidantCi

- `FidantCi` holds `fidant-ci-deploy`, the role that CI deploys with (`infra-deploys.md`), and the OIDC provider, one per account. In `fidant-poc` it also holds `fidant-release`, the role that the release job of `.github/workflows/release-jobs.yml`, and its copy job, which publishes the signed list of the release's files (0183), sign in as, which `.github/workflows/release.yml` calls at the branch `main` (0023 says why no tag can take that name). That role trusts only the token of the GitHub environment `app`, whose only deployment branch is `production` and which holds `FIDANT_POC_ACCOUNT` as its secret, and only from a job of `.github/workflows/release-jobs.yml` on the branch `main` (FID-285). The role has exactly the rights that `docs/decisions/0023-hosting-off-the-box.md` lists, as `docs/decisions/0045-pages-bucket-in-eu-north-1.md` and `docs/decisions/0207-release-role-restarts-only.md` amend them. `FidantCi` also holds `fidant-deploy-boundary`, the permissions boundary on every role and user of the member accounts' other stacks, and deploys through its own bootstrap, `fidantci` (`docs/decisions/0060-deploy-boundary-and-ci-qualifier.md`). CI never deploys `FidantCi`, and from step 5 of 0060's runbook the boundary refuses a deploy job that tries, unless such a way past it was left behind (0060, Consequences). Deploy it by hand once per account, only after the `production` environment is set up (in `fidant-poc`, the `app` environment too), and again after changing `apps/infra/src/ci.ts`, a `config.ts` name it reads or its props in `app.ts`: `pnpm --filter @fidant/infra cdk deploy FidantCi --force --profile fidant-dns`, then the same with `--profile fidant-poc`, from a checkout that holds 0060's code. `--force` publishes the template even when its key is already in the `fidantci` staging bucket (0060). After step 5 of 0060's runbook a deploy from a checkout without it fails with AccessDenied, and between its steps 2 and 5 nobody runs one, since it could undo step 2. Before the `fidant-poc` deploy, `gh api repos/fidant-labs/fidant/environments/app --jq '.deployment_branch_policy | [.protected_branches, .custom_branch_policies] | @tsv'` must print `false` and `true` separated by a tab, and `gh api repos/fidant-labs/fidant/environments/app/deployment-branch-policies --jq '.branch_policies[] | [.name, .type] | @tsv'` must print exactly one line, `production` and `branch` separated by a tab. After a change to the release role alone, `pnpm --filter @fidant/infra cdk diff FidantCi --profile fidant-dns` must print `There were no differences`, and only the `fidant-poc` deploy is needed. The first change that triggers `.github/workflows/deploy-infra.yml` merges only after that. If one account's deploy job fails at sign-in with "The web identity token provided could not be validated", `FidantCi` is missing from that account; deploy it again there.
- After a change to what `fidant-release` may do to the signaling service, only a release that restarts it shows whether AWS still allows the restart. If AWS refuses it, that release ends red before it uploads the web client, and fidant.se stays as it was: AWS starts no deployment, so the old task keeps running, and the old pages stay up. Nothing needs a quick fix, but every later release ends the same way until the role is put back. For 0207's change, steps 1 to 4 passed on 2026-12-27 and step 5 wasn't needed. Deploy such a change when you have time to watch a release, with a small pull request ready that changes one of the image's inputs (`IMAGE_INPUTS` in `.github/workflows/release-jobs.yml`), and merge nothing else until step 4 passes:
  1. Before the deploy, in the checkout you will deploy from, try the policy as the code writes it. This reads the account's ID and asks IAM's simulator, and changes nothing in AWS:

     ```sh
     sim() {
       for k in ecs:enable-execute-command=false ecs:enable-service-connect=false ecs:enable-execute-command=true ecs:enable-service-connect=true ecs:task-definition=x ecs:subnet=x; do
         d=$(aws iam "$@" --action-names ecs:UpdateService --resource-arns "arn:aws:ecs:eu-north-1:${a}:service/fidant/fidant-signal" --context-entries "ContextKeyName=${k%=*},ContextKeyType=string,ContextKeyValues=${k#*=}" --query 'EvaluationResults[0].EvalDecision' --output text --profile fidant-poc) || return 1
         echo "$k $d"
       done
     }
     a=$(aws sts get-caller-identity --query Account --output text --profile fidant-poc --region eu-north-1) &&
     p=$(pnpm -s --filter @fidant/infra cdk synth FidantCi --json --profile fidant-poc | jq -ce '.Resources[] | select(.Type == "AWS::IAM::Policy") | .Properties.PolicyDocument | select(any(.Statement[]; .Action == "ecs:UpdateService"))') &&
     sim simulate-custom-policy --policy-input-list "$p"
     ```

     It must print exactly these six lines:

     ```text
     ecs:enable-execute-command=false allowed
     ecs:enable-service-connect=false allowed
     ecs:enable-execute-command=true explicitDeny
     ecs:enable-service-connect=true implicitDeny
     ecs:task-definition=x implicitDeny
     ecs:subnet=x implicitDeny
     ```

     With another decision on any line, don't deploy. Fewer lines mean that a command failed, for example because the sign-in has expired, and say nothing about the policy: fix that and run it again. The simulator shows how IAM reads the policy, not which keys ECS sends with a real call, so step 4 is still needed.

  2. Deploy while no release runs. This starts the deploy only then, and does nothing otherwise:

     ```sh
     [ "$(gh run list --repo fidant-labs/fidant --workflow release.yml --limit 100 --json status --jq '[.[] | select(.status != "completed")] | length')" = 0 ] && pnpm --filter @fidant/infra cdk deploy FidantCi --force --profile fidant-poc
     ```

     If it starts no deploy, a release is running or `gh` failed: run it again later, and go on only once it has deployed. Then `pnpm --filter @fidant/infra cdk diff FidantCi --profile fidant-poc` must print `There were no differences`.

  3. Try the deployed policy, in the same terminal, because this uses step 1's `sim` and `a`. `sim simulate-principal-policy --policy-source-arn "arn:aws:iam::${a}:role/fidant-release"` must print the same six lines. Fewer lines mean that a command failed, as in step 1. When a line here has another decision, or step 2's `cdk diff` still shows differences after a deploy that ran, merge nothing and go to step 5.
  4. Merge the pull request that changes the image and watch its release. Once the run has ended, `gh run view <run id> --repo fidant-labs/fidant --log | grep -cE 'live names sha256:[0-9a-f]{64}, and the service runs it'` must print `1`. When it prints `0`, look in the log:
     - `(AccessDeniedException) when calling the UpdateService operation`, above `could not start a deployment`: AWS refused the restart. Go to step 5.
     - `live already names sha256:` and a digest: the release restarted nothing and shows nothing about the role. Wait for the next one that does.
     - Anything else isn't about this change: follow `release-failures.md`, then check the next release that restarts the service.
  5. The way back. A release that AWS refused has moved `live` back, unless its log says `could not move live back to sha256:`: then first move it back as `release-failures.md` says, but leave out the re-run it ends with. While `live` names the new image, the re-run below would print `live already names`, restart nothing and still upload the new web client. Undo only the role's code and its test, not the whole pull request, because this file and `apps/infra/AGENTS.md` name its decision record. With the number of the pull request that changed the role:

     ```sh
     m=$(gh pr view <number> --repo fidant-labs/fidant --json mergeCommit --jq .mergeCommit.oid) &&
     git fetch -q origin && git switch -c <branch> origin/main &&
     git diff "$m^1" "$m" -- apps/infra/src/ci.ts apps/infra/src/stacks.test.ts | git apply -R --3way &&
     git diff --cached --name-only
     ```

     It must end with the lines `apps/infra/src/ci.ts` and `apps/infra/src/stacks.test.ts`, and `pnpm --filter @fidant/infra test` must pass. Deploy from that branch with step 2's commands. For the change in 0207, step 3's command (in a new terminal, first define `sim` and `a` again as in step 1) must then print `allowed` on every line but `ecs:enable-execute-command=true`, which stays `explicitDeny`. If a release had failed, re-run all jobs of the newest release run, the one for `production`'s tip, and do step 4's check on it. Then open the branch as a pull request that also corrects what `apps/infra/AGENTS.md` and this file say the role allows, and the change's record: a Proposed one directly, an Accepted one, such as 0207, through a new record. Until it merges, nobody deploys `FidantCi` from `main`, because that would bring the refusal back.
