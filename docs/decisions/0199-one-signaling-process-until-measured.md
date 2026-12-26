# 0199: One signaling process until a measured trigger

- Status: Proposed
- Date: 2026-12-26
- Linear: FID-148
- Features: signaling, hosting

FID-148 asked four questions about hosting and DDoS. Three were answered in November 2026 and are built. This record is about the fourth: when signaling must run as more than one process, what triggers that, and how the processes share state. It also takes up what 0023 left to that question, a firewall on the signaling load balancer.

## Context

### The three answers that exist

| Question                                                                | Answer                                                                                                                      | Where                 | In the code on 2026-12-26                                                                                                            |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Where the app runs until production                                  | The pages in a bucket behind CloudFront, signaling in one Fargate container behind a load balancer in Stockholm, no app box | 0023, 0044, 0045      | `apps/infra/src/pages.ts`, and `apps/infra/src/signal.ts` with a desired count of 1. `apps/infra/src/box.ts` makes only relay boxes. |
| 2. Whether the site and `/signal` go behind CloudFront and its firewall | The pages do, on the free flat-rate plan, which bills no overage. `/signal` doesn't.                                        | 0023                  | `planTier: "FREE"` and a web ACL without rules in `pages.ts`, and no web ACL in `signal.ts`                                          |
| 3. Whether the relay cap counts cost instead of bytes                   | Yes, 20 USD of estimated overage a month                                                                                    | 0021, amended by 0044 | `relayOverageBudgetUsd = 20` in `apps/infra/src/config.ts`, read by the cap in `box.ts`                                              |

### What one process holds

`attachSignaling` in `apps/server/src/signaling.ts` keeps everything about links in memory: who hosts each link and who is its guest, parked joins (0074), group links' extra senders (0118), armed attempts (0033), and the counts behind each limit. A sender and its recipient find each other only when both sockets reach the same process. Nothing is stored, so a restart empties it, and the clients host and join again (0018, 0025).

The rest of the server needs no sharing. Each process would check the relays itself and derive the same relay secrets from the same master, and Slack's commands keep no state.

The service never runs two tasks, not even during a release, because two would split the pairs. So a server release leaves about 2 minutes or more without signaling (0023). Transfers whose connection is open go on. The other clients try again by themselves, each after a random wait of up to 30 s (`retryDelay` in `packages/transfer/src/signaling-client.ts`).

### What was measured

On 2026-12-26 the server from `main` held 1,000 to 8,000 open sockets on a Mac, one or two runs for each count, with only the socket limit raised above 1,000. An open, idle socket took about 65 KB of memory, and at today's limit of 1,000 sockets the process used less than half of the 512 MB its task has. It ran on Node 26.13.1; the image has 26.15.0. The task itself, the load balancer and sockets on real networks were not measured. The measurements are kept with the issue.

### What can be observed today

`FidantSignal`'s own two metrics, `RelayKeyReturns` and `RelayCertDaysLeft`, are about the relays. AWS sends these about the load by itself:

- `ActiveConnectionCount` of the load balancer: "The total number of concurrent TCP connections active from clients to the load balancer and from the load balancer to targets" ([metrics](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-cloudwatch-metrics.html)). An open socket is therefore two. Connections that carry no socket count too, so it reads high.
- `CPUUtilization` and `MemoryUtilization` of the service, for Fargate too ([ECS metrics](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/available-metrics.html)).

The server also logs each socket it refuses at the limit, as `upgrade-rejected` with reason `full`.

All AWS pages were read on 2026-12-26.

## Options considered

### More than one process

| Option                                                                                                                     | For                                                                                                                                | Against                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. One process, and a measured trigger                                                                                     | Nothing to build or run. One process carries today's limit with room to spare.                                                     | One process is one point of failure, and each server release drops every socket.                                                                                                                                 |
| B. Shard by a rule: both ends compute the same server from the link ID and the published list (rendezvous hashing)         | No shared state and no new infrastructure beyond another copy of the service. The link format stays.                               | The rule depends on the list, so a page opened before a server was added and one opened after disagree about some links. Nobody can choose the nearest server.                                                   |
| C. Shard by name: the link says which server it uses, and a link that names none means the first                           | As B, and a change to the list moves no link. Whoever makes the link can choose a server that is near and up, which FID-649 needs. | A link format change: both senders, both receivers, the version floor and the documentation.                                                                                                                     |
| D. A shared store: any process serves any link, a store maps link to process, and a channel forwards messages between them | Clients change nothing. Tasks can be added and replaced one at a time.                                                             | New infrastructure that sees link IDs, who pairs with whom and resume tokens, that must be up for every pairing, that ties signaling to a provider before FID-26 has chosen one, and that a local run needs too. |
| E. Several processes or threads inside one task                                                                            | Uses more than one core.                                                                                                           | The same state problem inside the task, and still one machine.                                                                                                                                                   |

`AGENTS.md` says to add infrastructure only when a feature needs it. A adds none, B and C add a second copy of what exists, and D adds a new kind.

### The trigger

| Option                                       | For                                                              | Against                                                             |
| -------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| Sockets, read from `ActiveConnectionCount`   | Measured today. Rises before anyone is refused.                  | Reads high, and doesn't tell people from an attack.                 |
| Refused sockets (`upgrade-rejected`, `full`) | Exact.                                                           | Too late: people are already refused. Needs a metric filter.        |
| CPU of the task                              | Measured today. Covers work the socket count doesn't show.       | Says little about how many sockets are open.                        |
| Releases without dropped sockets             | A release interrupts everyone who still waits for the other end. | More processes don't give it: a socket still ends with its process. |

### Withstanding a flood

| Option                               | For                                                                                                                                                                                                                                                                                                                                                                                                   | Against                                                                                                                                                                                                                                                             |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alarms on what is already measured   | Small. Someone is told.                                                                                                                                                                                                                                                                                                                                                                               | Stops nothing.                                                                                                                                                                                                                                                      |
| A web ACL on the load balancer       | It enables AWS's protection of a load balancer against known malicious sources during an attack ([resource-level protection](https://docs.aws.amazon.com/waf/latest/developerguide/waf-anti-ddos-alb.html)), and it can hold a rate limit per source address ([rate-based rules](https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-high-level-settings.html)). | With one rule, 6 USD a month until 31 January 2027, then about 7.30 USD (0.01 USD an hour for the load balancer, with no charge for the web ACL or its rules). In both periods also 0.60 USD per million requests ([pricing](https://aws.amazon.com/waf/pricing/)). |
| A lower limit of sockets per address | One constant.                                                                                                                                                                                                                                                                                                                                                                                         | People behind one office or carrier address share the 32 already.                                                                                                                                                                                                   |
| `/signal` behind CloudFront          | Absorbs floods at the edge.                                                                                                                                                                                                                                                                                                                                                                           | 0023 decided against it, and nothing here changes its reasons.                                                                                                                                                                                                      |
