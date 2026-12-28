# The relay cost cap

- A Lambda in `FidantApp` runs every 5 minutes and closes the relay's ports once the month's estimated overage reaches the budget (`docs/decisions/0021-relay-cost-cap.md`). "Read the month's totals" and "Lift the cap" in 0021 are the runbooks for those. To get the relay back while the cap is active, lift the cap: it needs none of the steps below.
- The cap saves `"capped":true` in `/fidant/relay-cap` before it closes the ports, and `"capped":false` after it has opened them. So the next run finishes what a failed run left half done.
- A run that can't read or save that state closes nothing. "Fidant relay cap failing" goes off after 3 failed runs in a row, and until it is fixed nothing limits the bill.
- The state counts traffic by box name. A pull request that puts `apps/infra/relay/install.sh` back exactly as it was gives the new box a name that an earlier box had. In the same month, the cap then counts only the larger of the two boxes' traffic, so change a comment in the file too.

## When the cap doesn't run

"Fidant relay sto has more than one box, or no box count" goes off an hour after the last run that counted the boxes. `aws events list-rules --name-prefix FidantApp-RelayCapSchedule --query 'Rules[].State' --output text --profile fidant-poc --region eu-north-1` must print `ENABLED`. If it prints `DISABLED`, someone paused the cap: do step 5 below.

## Change the relay's ports by hand

Pause the schedule first. While the cap is active, every run closes the ports again, within 5 minutes. The commands need `jq`. Run them in one shell, after `aws sso login --sso-session fidant`.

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

6. Fifteen minutes later, `aws ssm get-parameter --name /fidant/relay-cap --query Parameter.Value --output text --profile fidant-poc --region eu-north-1 | jq .capped` must print `false`, and step 4 the same lines as before. `true` means that the estimate is still at or above the budget and the ports are closed again, or that a run failed: its log is in the group that `aws logs describe-log-groups --log-group-name-prefix FidantApp-RelayCapLogs --query 'logGroups[].logGroupName' --output text --profile fidant-poc --region eu-north-1` names.
