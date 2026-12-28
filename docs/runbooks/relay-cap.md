# The relay cost cap

- A Lambda in `FidantApp` runs every 5 minutes and closes the relay's ports once the month's estimated overage reaches the budget (`docs/decisions/0021-relay-cost-cap.md`). "Read the month's totals" and "Lift the cap" in 0021 are the runbooks for those. To get the relay back while the cap is active, lift the cap: it needs none of the steps below, but the budget's number in `apps/infra/src/stacks.test.ts` changes with it. "Change the relay's ports by hand" below replaces 0011's "Pause the cap", as 0015, 0021, 0044 and 0089 amend it (`docs/decisions/0231-relay-cap-steps-in-a-runbook.md`).
- The cap saves `"capped":true` in `/fidant/relay-cap` before it closes the ports, and `"capped":false` after it has opened them. So the next run finishes what a failed run left half done.
- A run that can't read or save that state closes nothing. "Fidant relay cap failing" goes off after 3 failed runs in a row, and until it is fixed nothing limits the bill.
- The state counts traffic by box name, and the name carries a hash of what the box was made with. A pull request that puts all of that back exactly as it was gives the new box a name that an earlier box had. In the same month, the cap then counts only the larger of the two boxes' traffic in each direction, so change a comment in `apps/infra/relay/install.sh` too. "Box scripts" in `apps/infra/AGENTS.md` lists the inputs.

## When the cap doesn't run

"Fidant relay sto has more than one box, or no box count" goes off an hour after the last run that counted the boxes. `aws events list-rules --name-prefix FidantApp-RelayCapSchedule --query 'Rules[].State' --output text --profile fidant-poc --region eu-north-1` says which case it is:

- `DISABLED`: someone paused the cap. Do step 5 below.
- `ENABLED`: the schedule is on. First list the relay's boxes with the command in `relay-box.md`, under this alarm. More than one box: follow that bullet first. One box: read the cap's log of the last 15 minutes:

  ```sh
  g=$(aws logs describe-log-groups --log-group-name-prefix FidantApp-RelayCapLogs --query 'logGroups[0].logGroupName' --output text --profile fidant-poc --region eu-north-1) &&
    aws logs tail "$g" --since 15m --profile fidant-poc --region eu-north-1
  ```

  An error there is the cause. No lines at all mean that the schedule doesn't reach the Lambda.
- Nothing, and no error from `aws`: the rule is gone. Look for who deleted it with "Finding the calls behind an alarm" in `docs/decisions/0087-detect-ways-back-in.md`, for the alarm "Fidant AWS write to an alarm, log or mail service". A deploy whose template hasn't changed doesn't put it back.

## Change the relay's ports by hand

Pause the schedule first. While the cap is active, every run closes the ports again, within 5 minutes. The commands need `jq`. Run them in one shell, after `aws sso login --sso-session fidant`. They have not been run against AWS yet: correct this file if one prints something else.

While the cap is paused, nothing closes the ports, and outbound traffic past the 2 TB allowance costs 0.09 USD/GB. "Fidant relay sto unavailable", "Fidant relay status unreachable" and the two traffic alarms get no new data either. These alarms go off because of the steps themselves: "Fidant AWS write to an alarm, log or mail service" at steps 1 and 5, "Fidant AWS box ports or relay cap role changed" and "Fidant AWS write to a compute service" at step 3, "Fidant relay sto has more than one box, or no box count" after an hour, and possibly "Fidant AWS trail silent" after 3 hours.

1. Pause the schedule. It must print `DISABLED`:

   ```sh
   rule=$(aws events list-rules --name-prefix FidantApp-RelayCapSchedule --query 'Rules[].Name' --output text --profile fidant-poc --region eu-north-1) &&
     aws events disable-rule --name "$rule" --profile fidant-poc --region eu-north-1 &&
     aws events describe-rule --name "$rule" --query State --output text --profile fidant-poc --region eu-north-1
   ```

2. Wait 2 minutes. A run that had started can last 30 seconds, and EventBridge takes a short time to apply the change.
3. Open the ports that the cap itself would open. The command takes them from the cap's own settings, and does nothing unless the schedule is paused. It must print one line for each relay box, `Succeeded` or `Started`:

   ```sh
   [ "$(aws events list-rules --name-prefix FidantApp-RelayCapSchedule --query 'Rules[].State' --output text --profile fidant-poc --region eu-north-1)" = DISABLED ] &&
     boxes=$(aws lambda list-functions --query "Functions[?starts_with(FunctionName, 'FidantApp-RelayCap')].Environment.Variables.BOXES" --output json --profile fidant-poc --region eu-north-1 | jq -r '.[]' | jq -c '.[]') &&
     [ -n "$boxes" ] &&
     printf '%s\n' "$boxes" | while read -r box; do
       aws lightsail put-instance-public-ports --instance-name "$(printf '%s' "$box" | jq -r .box)" --port-infos "$(printf '%s' "$box" | jq -c .openPorts)" --query operation.status --output text --profile fidant-poc --region eu-north-1
     done
   ```

4. Check the ports, a minute later:

   ```sh
   printf '%s\n' "$boxes" | while read -r box; do
     aws lightsail get-instance-port-states --instance-name "$(printf '%s' "$box" | jq -r .box)" --output json --profile fidant-poc --region eu-north-1 | jq -r '.portStates[] | select(.state == "open") | "\(.protocol) \(.fromPort)-\(.toPort)"' | sort
   done
   ```

   For each relay box it must print these lines and no others:

   ```text
   tcp 22-22
   tcp 443-443
   tcp 80-80
   udp 3478-3478
   udp 49152-65535
   ```

5. Resume the schedule once the month's estimate is under the budget, or the next run closes the ports again. It must print `ENABLED`:

   ```sh
   rule=$(aws events list-rules --name-prefix FidantApp-RelayCapSchedule --query 'Rules[].Name' --output text --profile fidant-poc --region eu-north-1) &&
     aws events enable-rule --name "$rule" --profile fidant-poc --region eu-north-1 &&
     aws events describe-rule --name "$rule" --query State --output text --profile fidant-poc --region eu-north-1
   ```

6. Fifteen minutes later, check that a run has finished since step 5. It must print `true`:

   ```sh
   g=$(aws logs describe-log-groups --log-group-name-prefix FidantApp-RelayCapLogs --query 'logGroups[0].logGroupName' --output text --profile fidant-poc --region eu-north-1) &&
     aws logs filter-log-events --log-group-name "$g" --start-time $((($(date +%s) - 600) * 1000)) --filter-pattern RelayMonthBytes --output json --profile fidant-poc --region eu-north-1 | jq '.events | length > 0'
   ```

   A run logs `RelayMonthBytes` only after it has made its port changes, if any, and saved the state. `false` means that no run got that far in the last 10 minutes: read the log as "When the cap doesn't run" says.

7. `aws ssm get-parameter --name /fidant/relay-cap --query Parameter.Value --output text --profile fidant-poc --region eu-north-1 | jq .capped` must print `false`, and step 4 the same lines as before. `true` means that the estimate is still at or above the budget, and the ports are closed again.
