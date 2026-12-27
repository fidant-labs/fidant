# Signaling (FidantSignal)

- `FidantSignal` (account `fidant-poc`, eu-north-1) runs fidant.se's signaling, Slack's commands and the end of Slack's install behind the load balancer that `sto.signal.fidant.se` names (`docs/decisions/0023-hosting-off-the-box.md`, `docs/decisions/0032-slack-and-mattermost-commands.md`): a VPC with two public subnets and no NAT gateway, the load balancer `fidant-signal`, the cluster `fidant` with the service `fidant-signal`, which runs one Fargate task of the image tagged `live` in the registry `fidant-signal`, and the relay master in Secrets Manager. It joins the CDK app only once `certificateIds.signal.sto` in `apps/infra/src/config.ts` holds its certificate's ID. Its first deploy needs an image tagged `live`, or the service never settles and the deploy job waits up to its 60-minute timeout, so the pull request that first adds it merges only when `aws ecr describe-images --repository-name fidant-signal --image-ids imageTag=live --region eu-north-1 --profile fidant-poc --query 'length(imageDetails)' --output text` prints `1`. A deploy of `FidantSignal` and a release both start deployments of the one service, and the queue the two workflows share holds their runs one at a time (see Merging in `AGENTS.md` for what it leaves out). No person reads or prints the relay master in Secrets Manager. The task's start-up role reads it, a maintainer can, and the CloudFormation execution roles that deploys to `fidant-poc` run with can, so any deploy job in `fidant-poc` can, through what it deploys (`docs/decisions/0060-deploy-boundary-and-ci-qualifier.md`). It exists when ``aws secretsmanager describe-secret --secret-id "$(aws cloudformation describe-stack-resources --stack-name FidantSignal --region eu-north-1 --profile fidant-poc --query "StackResources[?starts_with(LogicalResourceId, 'RelayMaster')].PhysicalResourceId" --output text)" --region eu-north-1 --profile fidant-poc --query 'ARN != `null`' --output text`` prints `True`, which shows no value and no account ID. The stack also holds Slack's signing secret and the key that signs Slack post targets, and Slack's client secret, which a maintainer places by hand (`docs/decisions/0032-slack-and-mattermost-commands.md`, Runbook); until then each holds a generated JSON placeholder, which turns `/slack/command` off for the first two and `/slack/oauth` for the client secret. Raising `relayMasterGeneration` in `config.ts` makes a new relay master and restarts the task. After a release or a deploy, the task runs the image `live` names when `aws ecs describe-tasks --cluster fidant --tasks "$(aws ecs list-tasks --cluster fidant --service-name fidant-signal --desired-status RUNNING --region eu-north-1 --profile fidant-poc --query 'taskArns[0]' --output text)" --region eu-north-1 --profile fidant-poc --query 'tasks[0].containers[0].imageDigest' --output text` prints the same digest as `aws ecr describe-images --repository-name fidant-signal --image-ids imageTag=live --region eu-north-1 --profile fidant-poc --query 'imageDetails[0].imageDigest' --output text`.

## When an alarm goes off

Three alarms in `FidantApp` email budget-alert@fidant.se through the topic "Fidant relay", when they go off and when they are over. They cost $0.10 each a month, and their one custom metric at most $0.30. In all three cases, the transfers whose connection is open go on.

| Alarm                                         | It goes off when                                                                   | What it means                                                                                                                                                                                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Fidant signaling nears its connection limit" | The load balancer has 1,200 or more open connections in each of 5 minutes in a row | The load balancer counts an open page or CLI twice, so at most 600 are open. The server takes 1,000 (`LIMITS.sockets` in `apps/server/src/signaling.ts`). The third alarm says when it starts to refuse.                                |
| "Fidant signaling CPU at 60 % or more"        | The task's CPU averages 60 % or more in each of three 5-minute periods in a row    | A rush of traffic, or a fault in the server.                                                                                                                                                                                            |
| "Fidant signaling full, connections refused"  | The server refused at least one connection in 5 minutes because it had 1,000 open  | Nobody new can connect until a place is free: new transfers don't start, and one that lost its connection can't recover. A sender's open page or CLI tries again by itself, at most 30 s apart. A recipient's page gives up after 30 s. |

- A release or a replaced task sets none of them off. A new task starts with no connections, minutes without data count as fine, and the CPU alarm needs 15 minutes in a row.
- They say nothing about a server that is down. "Fidant relay status unreachable" does, after about 10 minutes.

What to do, in one bash or zsh shell after `aws sso login --sso-session fidant`. Every command only reads:

1. Set up, and look at the last 3 hours:

   ```sh
   P=(--profile fidant-poc --region eu-north-1)
   since=$(jq -nr 'now - 10800 | floor | todate'); now=$(jq -nr 'now | floor | todate')
   aws cloudwatch get-metric-statistics --namespace AWS/ECS --metric-name CPUUtilization --dimensions Name=ClusterName,Value=fidant Name=ServiceName,Value=fidant-signal --statistics Average --period 300 --start-time "$since" --end-time "$now" --output json "${P[@]}" | jq -r '.Datapoints | sort_by(.Timestamp)[] | "CPUUtilization \(.Timestamp) \(.Average | floor) %"'
   m=$(aws cloudwatch describe-alarms --alarm-names "Fidant signaling nears its connection limit" --query 'MetricAlarms[0].Metrics' --output json "${P[@]}")
   aws cloudwatch get-metric-data --metric-data-queries "$m" --start-time "$since" --end-time "$now" --output json "${P[@]}" | jq -r '.MetricDataResults[0] | [.Timestamps, .Values] | transpose | sort[] | "connections \(.[0]) \(.[1])"'
   ```

   It must print lines that start with `CPUUtilization` and lines that start with `connections`. If either kind is missing, its call failed or found no data. The load balancer's connections are both sides added up, so at most half of the number are open pages and CLIs. The CloudWatch console shows the same metrics over weeks.

2. Count what the server refused in the same time, by reason:

   ```sh
   g=$(aws logs describe-metric-filters --metric-name SignalFull --metric-namespace Fidant --query 'metricFilters[0].logGroupName' --output text "${P[@]}")
   aws logs filter-log-events --log-group-name "$g" --start-time "$(jq -nr --arg t "$since" '$t | fromdate * 1000')" --filter-pattern '{ $.event = "upgrade-rejected" }' --query 'events[].message' --output json "${P[@]}" | jq -r 'map(fromjson.reason) | (group_by(.)[] | "\(.[0]) \(length)"), "end"'
   ```

   It prints a line for each reason, such as `full 12`, and then `end`. Only `end` means that it refused no WebSocket, and no `end` means that a call failed. It doesn't count the connections closed at the server's limit on all connections (0206) or the refused requests with a body (0210). `address` means that one network address tried to hold more than its 32 connections. The log holds no address, so it can't show whose.

3. Decide which of these it is:
   - **It began with a release or a deploy.** Compare the time in step 1 with the newest `release.yml` and `deploy-infra.yml` runs. A server that uses more CPU or keeps more connections than the one before is a fault. A revert pull request on `main` takes it back (Releasing in the root `AGENTS.md`).
   - **More people use Fidant.** The numbers rose over days. For connections, a pull request raises `LIMITS.sockets` in `apps/server/src/signaling.ts` and `signalConnectionsWarning` in `apps/infra/src/config.ts` with it, which a test ties together. FID-148 has the measurements. First do the memory arithmetic in 0204 again, and check that the task's memory also holds the other connections that 0206 allows. For CPU, a pull request gives the task more in `apps/infra/src/signal.ts`.
   - **Someone holds connections on purpose.** The numbers rose within minutes and not after a release. About 32 addresses can hold all 1,000 places, and nothing in front of the server limits an address. Don't restart the task; tell the other maintainer.

## Trying each alarm once

A maintainer runs this once after the deploy that adds the alarms, and again after a change to one. An agent runs none of it. It passed on 2026-12-27, and each alarm sent its two emails: an output that differs from the one given stops it until a maintainer knows why. It puts no load on the service. Tell the other maintainer first, because it sends emails. Once `FidantWatch` is deployed with the service watches (0195), step 4 sets off "Fidant AWS write to an alarm, log or mail service", and so does the deploy that adds the alarms. Before that, no "Fidant AWS ..." alarm counts either.

The deploy itself sends up to three emails that say OK, one when each new alarm first gets its state. Use one bash or zsh shell, and run step 1 of "When an alarm goes off" first, for `P`, `since` and `now`.

1. **The three alarms are there and at rest.** `aws cloudwatch describe-alarms --alarm-name-prefix "Fidant signaling " --query 'MetricAlarms[].[StateValue,AlarmName]' --output text "${P[@]}"` must print three lines, each starting with `OK`.
2. **The filter counts a full server and nothing else.** This tries the deployed pattern on three made-up lines, which reach neither the log nor the metric:

   ```sh
   p=$(aws logs describe-metric-filters --metric-name SignalFull --metric-namespace Fidant --query 'metricFilters[0].filterPattern' --output text "${P[@]}")
   aws logs test-metric-filter --filter-pattern "$p" --log-event-messages '{"event":"upgrade-rejected","reason":"full"}' '{"event":"upgrade-rejected","reason":"address"}' '{"event":"rate-limited"}' --query 'matches[].eventMessage' --output text "${P[@]}"
   ```

   It must print only `{"event":"upgrade-rejected","reason":"full"}`.

3. **The other two alarms read our service.** Step 1 of "When an alarm goes off" printed lines with `connections` and with `CPUUtilization`, and ``aws cloudwatch list-metrics --namespace AWS/ApplicationELB --metric-name ActiveConnectionCount --recently-active PT3H --query 'Metrics[?length(Dimensions)==`1`].Dimensions[0].Value' --output text "${P[@]}"`` must print one name, which starts with `app/fidant-signal/`. A second name means that the alarm adds up two load balancers, or that one was replaced in the last few hours.
4. **Each alarm emails, and goes back to OK.** Set each to ALARM by hand. CloudWatch puts it back at its next look at the numbers:

   ```sh
   t=$(jq -nr 'now | floor | todate')
   for a in "Fidant signaling nears its connection limit" "Fidant signaling CPU at 60 % or more" "Fidant signaling full, connections refused"; do
     aws cloudwatch set-alarm-state --alarm-name "$a" --state-value ALARM --state-reason "A maintainer tries the alarm" "${P[@]}" && echo "set: $a"
   done
   ```

   It must print three lines that start with `set:`. Wait 10 minutes, and run:

   ```sh
   aws cloudwatch describe-alarm-history --start-date "$t" --output json "${P[@]}" | jq -r '[.AlarmHistoryItems[] | select(.AlarmName | startswith("Fidant signaling "))] | group_by(.AlarmName)[] | "\(map(select(.HistorySummary | test("to ALARM$"))) | length) \(map(select(.HistorySummary | test("to OK$"))) | length) \(map(select(.HistorySummary | startswith("Successfully executed action"))) | length) \(.[0].AlarmName)"'
   ```

   It must print three lines that start with `1 1 2`: once to ALARM, once back to OK, and two emails handed to the topic. budget-alert@fidant.se must have two emails for each alarm, one that says ALARM and one that says OK.

This doesn't try the thresholds against a real load. `apps/infra/src/stacks.test.ts` checks the numbers, and `apps/server/src/signaling.test.ts` that a full server refuses.
