# 0199: One signaling process until a measured trigger

- Status: Accepted
- Date: 2026-12-28
- Linear: FID-148
- Features: signaling, hosting

FID-148 asked four questions about hosting and DDoS. Three were answered in November 2026 and are built. This record decides the fourth: when signaling must run as more than one process, what triggers that, and how the processes share state. It also decides what 0023 left to that question, a firewall on the signaling load balancer: none for now. It amends 0006 (`0006-signaling-limits-and-turn-credentials.md`): read it with the replacement under Decision.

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

The service never runs two tasks, not even during a release, because two would split the pairs. So a server release leaves about 2 minutes or more without signaling (0023). Transfers whose connection is open go on. A sender still waiting tries again by itself until the server is back, after random waits of at most 30 s (`retryDelay` in `packages/transfer/src/signaling-client.ts`).

### What was measured

On 2026-12-26 the server from `main` held 1,000 to 8,000 open sockets on a Mac, one or two runs for each count. Above 1,000 it was a copy with raised limits. An open, idle socket took about 65 KB of memory, and at today's limit of 1,000 sockets the process used less than half of the 512 MB its task has. It ran on Node 26.13.1; the image has 26.15.0. The task itself, the load balancer and sockets on real networks were not measured. The measurements are kept with the issue.

### What can be observed today

`FidantSignal` makes three metrics of its own. `RelayKeyReturns` and `RelayCertDaysLeft` are about the relays. `SignalFull` (FID-1005) counts the sockets that the server refuses at the limit, which it logs as `upgrade-rejected` with reason `full`. AWS sends these about the load by itself:

- `ActiveConnectionCount` of the load balancer: "The total number of concurrent TCP connections active from clients to the load balancer and from the load balancer to targets" ([metrics](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-cloudwatch-metrics.html)). An open socket is therefore two. Connections that carry no socket count too, so it reads high.
- `CPUUtilization` and `MemoryUtilization` of the service, for Fargate too ([ECS metrics](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/available-metrics.html)).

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
| Refused sockets (`upgrade-rejected`, `full`) | Exact for the limit on sockets. Measured since FID-1005.         | Too late: people are already refused.                               |
| CPU of the task                              | Measured today. Covers work the socket count doesn't show.       | Says little about how many sockets are open.                        |
| Releases without dropped sockets             | A release interrupts everyone who still waits for the other end. | More processes don't give it: a socket still ends with its process. |

### Withstanding a flood

| Option                                      | For                                                                                                                                                                                                                                                                                                                                                                                                   | Against                                                                                                                                                                                                                                                             |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alarms on what is already measured (chosen) | Small, and built (FID-1005). Someone is told.                                                                                                                                                                                                                                                                                                                                                         | Stops nothing.                                                                                                                                                                                                                                                      |
| A web ACL on the load balancer, now         | It enables AWS's protection of a load balancer against known malicious sources during an attack ([resource-level protection](https://docs.aws.amazon.com/waf/latest/developerguide/waf-anti-ddos-alb.html)), and it can hold a rate limit per source address ([rate-based rules](https://docs.aws.amazon.com/waf/latest/developerguide/waf-rule-statement-type-rate-based-high-level-settings.html)). | With one rule, 6 USD a month until 31 January 2027, then about 7.30 USD (0.01 USD an hour for the load balancer, with no charge for the web ACL or its rules). In both periods also 0.60 USD per million requests ([pricing](https://aws.amazon.com/waf/pricing/)). |
| A lower limit of sockets per address        | One constant.                                                                                                                                                                                                                                                                                                                                                                                         | People behind one office or carrier address share the 32 already.                                                                                                                                                                                                   |
| `/signal` behind CloudFront                 | Absorbs floods at the edge.                                                                                                                                                                                                                                                                                                                                                                           | 0023 decided against it, and nothing here changes its reasons.                                                                                                                                                                                                      |

## Decision

Option A: signaling stays one process. When one process is no longer enough, option C: the link names its server. No shared store. The load balancer gets no web ACL now. That is the step to take if an alarm shows a real flood of requests.

### The trigger

Look at the load balancer's `ActiveConnectionCount` (statistic `Sum`, period 60 seconds) and at the service's `CPUUtilization`. A step below is due when either of these happens on an ordinary day, not during a flood:

- **Sockets:** `ActiveConnectionCount` stays at or above 1,200 for 5 minutes in a row. That is at most 600 open sockets, 60 % of the limit. When the limit changes, the number follows: 1.2 times the limit.
- **CPU:** `CPUUtilization` averages 60 % or more for 15 minutes in a row.

A refusal with reason `full` on an ordinary day means that the trigger was missed.

FID-1005 added three alarms for this, which email the maintainers: "Fidant signaling nears its connection limit", "Fidant signaling CPU at 60 % or more" and "Fidant signaling full, connections refused". `docs/runbooks/signaling.md` says what to do when one goes off.

### The steps

| Trigger                                                                                | Step                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sockets, at today's limit of 1,000                                                     | 1. A task with 1 GB of memory, about 1.80 USD a month more, `LIMITS.sockets` of at most 3,000 and `queuedBytes` of 96 MiB (0204), once the measurement is repeated on the change. By 0204's arithmetic that takes about 810 MB.                                                                                             |
| Sockets, at the new limit                                                              | 2. A task with 1 vCPU and 2 GB, a limit of at most 6,000 and `queuedBytes` of 192 MiB. By the same arithmetic that takes about 1.5 GB. It costs about 40 USD a month instead of 10, at FID-148's prices (0.0445 USD per vCPU-hour, 0.0049 USD per GB-hour). The server runs on one thread, so more than 1 vCPU buys little. |
| CPU                                                                                    | Step 2's task. A higher socket limit doesn't help here. The server's own certificate has a P-256 key already.                                                                                                                                                                                                               |
| Either one after step 2, or the day Fidant runs signaling in a second region (FID-649) | 3. A second process, sharded by name.                                                                                                                                                                                                                                                                                       |

Both steps raise `queuedBytes` with the sockets, so that each keeps the share 0204 gives it, about 33 KB. Whoever takes one does 0204's arithmetic again and checks that the memory also holds 0206's connections.

A release that drops sockets is not a trigger, because a socket ends with its process however many there are. If the gap at a release starts to matter, a blue/green deployment is the thing to try first. It moves new connections from the old task to the new one in one step, so the pairs would be split only briefly. That is untried.

### How two processes share state

They don't. Each process has a name of its own and an entry in `/signals.json`, which already is a list. Whoever makes the link picks one server and puts its ID in it: the sender for a send link, the recipient's page or CLI for a request link. The other end connects to the server the link names. A link that names none means the first entry, so links made before the change keep working. Both ends of a link then meet in one process, and the pairing in `signaling.ts` stays as it is.

- C is preferred to B because a list that changes moves no link, and because a second region needs a choice of server.
- D is rejected for as long as C works. It would add a store that knows who pairs with whom, and a part that stops every new transfer when it is down.
- The issue that builds it decides where the ID goes in the link, what a page does when the named server is down, and what becomes of the limits that count for the whole server: the limits per address (0006, 0210) and the mail limits (0012) would each apply once per process. Any process can answer a relay's request for its secret, because all have the same master.

### DDoS

- The pages have what CloudFront and its flat-rate plan give, and a flood there costs nothing extra (0023).
- The relay closes on cost, not on bytes (0021). Its addresses can't be hidden, because browsers need them.
- Signaling has the server's own limits (0006, 0204, 0206, 0210) and AWS's Shield Standard, which is on for every AWS customer at no charge, against common network and transport layer attacks ([Shield Standard](https://docs.aws.amazon.com/waf/latest/developerguide/ddos-standard-summary.html)).
- **The load balancer gets no web ACL now.** It would cost about 7 USD a month whether or not a flood comes. The server's limits and Shield Standard hold today, and the three alarms tell the maintainers when connections or CPU stay high, or when the server is full and refuses sockets.
- **If an alarm shows a real flood of requests, the step is a web ACL** with one rate-based rule per source address (FID-1009). It keeps no logs, no sampled requests and no metrics that hold an address, as the pages' web ACLs don't. It sees what the load balancer already sees, at the same company. Its pull request sets the rate, with room for many people behind one address, and tries how the rule treats a WebSocket after its upgrade, which AWS's pages we read don't say. The rule helps against many requests from few addresses. It does little against someone who holds the places: about 32 addresses with 32 sockets each fill the server, with fewer requests than a rule with that room would notice. Against those the web ACL has only AWS's protection against known malicious sources, so whoever takes the step first looks at what the flood does.
- The limits of 1,000 sockets and of 32 per address stay as they are.
- `/signal` stays off CloudFront.

This record replaces one sentence of 0006:

| Where                                                                                                                                                   | Now                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0006, Consequences, as 0023 replaces it: "The upgrade path is a firewall on the load balancer or more than one signaling process (FID-148 question 4)." | The upgrade path is a higher limit on sockets, and later a second signaling process. Against a flood of requests it is a web ACL on the load balancer (0199). |

## Consequences

- The capacity steps and the web ACL build nothing and cost nothing until a trigger or a flood says so. The alarms are there already.
- About 32 addresses can fill the 1,000 sockets, and nothing stops them automatically. Until the flood ends or is held back, new transfers may fail and one that loses its connection may not recover. Transfers whose connection is open go on. A web ACL takes a pull request and an infra deploy, does little against this kind of flood, and its rate and its effect on a WebSocket are untried until then.
- One process stays one point of failure. If the task or its zone fails, no new transfer starts until ECS has a new task up.
- FID-1009 stays open for the web ACL. Its pull request also updates the pages that say what the load balancer sees and keeps.
- The steps rest on measurements from a Mac. The first real reading is `CPUUtilization` and `MemoryUtilization` next to `ActiveConnectionCount` in production. If they disagree with the steps, a new record corrects them.
- C is a link format change when it comes: both senders and both receivers in one pull request, `MINIMUM_CLI`, `docs/how-fidant-works.md` and `/how/traces`.
- DDoS protection in the comparison of production hosts belongs to FID-26.
