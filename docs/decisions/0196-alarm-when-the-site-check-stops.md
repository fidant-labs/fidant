# 0196: An alarm when the check of fidant.se has stopped

- Status: Accepted
- Date: 2026-12-28
- Linear: FID-1000
- Features: hosting

This record amends 0183 (`0183-prove-the-served-code.md`), which stays Accepted. Read it with the rows under "Replacements".

## Context

- `.github/workflows/served-code.yml` compares fidant.se with the public code (0183). It runs on each push to `production` and on a schedule. It opens a public issue when something is wrong, but a check that has stopped opens none.
- 0183 planned a run about every hour and an alarm after 3 hours without a good one. It left both open until we knew how often GitHub starts the schedule.
- **GitHub starts it every 4 to 7 hours, not every hour.** These are all the scheduled runs up to 23:20 UTC on 27 December 2026. All six passed. It is a small sample, from two days at the end of December.

| Started (UTC)      | Since the one before |
| ------------------ | -------------------- |
| 26 December, 17:44 |                      |
| 26 December, 22:00 | 4 h 16 min           |
| 27 December, 01:39 | 3 h 39 min           |
| 27 December, 08:58 | 7 h 18 min           |
| 27 December, 16:20 | 7 h 22 min           |
| 27 December, 21:28 | 5 h 8 min            |

- An alarm after 3 hours would have gone off in each of the five gaps.
- Anyone can read the list of runs through GitHub's API without a token, [60 requests an hour from one address](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

## Options considered

How often the check runs, and when the alarm goes off:

| Option                                          | For                                                       | Against                                                                 |
| ----------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------- |
| **A. Keep GitHub's pace, alarm after 24 hours** | Nothing new to run. More than three times the longest gap | A check that has stopped goes unnoticed for more than a day             |
| **B. Keep GitHub's pace, alarm after 12 hours** | Notices sooner                                            | False alarms are likely: the longest of only five gaps was over 7 hours |
| **C. Start the check from AWS every hour**      | A run every hour, and a short limit                       | It needs a GitHub key stored in AWS, which can start workflows here     |

Which runs count:

| Option                  | For                           | Against                                                                                    |
| ----------------------- | ----------------------------- | ------------------------------------------------------------------------------------------ |
| **Scheduled runs only** | Sees a schedule that has died | A good run after a release doesn't count                                                   |
| **Every run**           | Fewer false alarms            | Releases hide a dead schedule until a quiet day, which is when nothing else runs the check |

Where the watcher lives:

| Option                                                | For                                                                                                                                               | Against                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **`FidantApp`**                                       | The relay cap's pattern, alarm topic and deploy from `main`. A revert undoes it. Code that calls the internet stays out of the management account | One merge to `main` can turn off both the check and its alarm                    |
| **`FidantWatch`**                                     | No CI job can change it                                                                                                                           | A Lambda in the management account, and a maintainer deploys each change by hand |
| **A heartbeat that the workflow sends to CloudWatch** | No request to GitHub, so none of its limits                                                                                                       | Gives the workflow, which holds no right in AWS today, a role there through OIDC |

## Decision

A, with scheduled runs only, watched from `FidantApp`. David chose A on 2026-12-28.

- **The look.** A small function in `FidantApp`, `apps/infra/src/site-check/index.mjs`, asks GitHub every hour for the newest scheduled run that passed. It fails when that run started 24 hours ago or more, when there is none, and when GitHub gives no usable answer. It holds no token and has no rights in AWS but Lambda's own logging rights.
- **The alarm.** "Fidant site check has stopped" goes off after six failed looks in a row. It emails the topic of the relay's alarms, budget-alert@fidant.se, and again when the check is back.
- **Six, because a refused request and a stopped check look the same to the alarm.** If GitHub refused one look in ten, each by chance, three in a row would send a false alarm about 0.7 times a month, and six under 0.001 times. One in ten is a guess, and refusals that come in clusters make both numbers higher.
- **When the check stops, the email comes 29 to 30 hours after the last good run started.** Looks that GitHub refuses can set it off sooner. The first look to fail comes 24 to 25 hours after that start, and the sixth 5 hours later. CloudWatch needs a few minutes more.
- **Looks that stop** set the alarm off too, but later than six failed ones. An alarm looks at more hours than the six it needs, its evaluation range. While that range holds six looks or more, it judges by the newest six. With fewer, it counts missing ones as failed, but only as many as it lacks, and it still counts every real look ([AWS](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarms-and-missing-data.html)). So when the looks stop after a good one, the alarm goes off only once no good look is left in the range. That page doesn't say how long the range is for an hourly alarm.
- **The time comes from the event.** The function counts from the `time` of the event that starts it, or from its clock when that is later. A maintainer can so give it a time two days ahead and see it fail, without turning the check off for a day. A missing or unreadable time makes it fail, and an earlier one changes nothing.
- **What we say.** `/security` says that the check runs several times a day and after new releases, that hours can pass between two runs, what it can miss, and that we could change it or switch it off.

### Replacements

This record amends 0183. Read it with these:

| Where 0183 says                                                                                                          | Read                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The summary and step 3: the check runs "about every hour". The table under Options and step 5: "hourly"                  | The schedule asks for every hour. GitHub starts it several times a day. It also runs on each push to `production`                                                                     |
| The summary: a swap is found "usually within about an hour"                                                              | Within hours: at the next run                                                                                                                                                         |
| Step 3: an alarm "goes off after 3 hours without a good run"                                                             | After six hourly looks in a row that find no good scheduled run from the last 24 hours                                                                                                |
| Step 3: "a build changed on purpose and a disabled workflow must each raise their alarm"                                 | The changed build did, on 2026-12-26. Instead of disabling the workflow, a maintainer gives the function a later time and sets the alarm off by hand (`docs/runbooks/served-code.md`) |
| The notes of 2026-12-26: the alarm for a stopped check and the text on `/security` are not built, and what is still open | Both are built, and this record settles the rest                                                                                                                                      |
| "What we could say on `/security`", the row "Step 3"                                                                     | The text under "How the code we serve is checked" on `/security`                                                                                                                      |
| Consequences: "A visitor can get bad code for an hour or more before the alarm"                                          | For several hours or more                                                                                                                                                             |
| Consequences: "The alarm outside GitHub was not priced"                                                                  | About $0.10 a month                                                                                                                                                                   |

## Consequences

- A swap that hits everyone can last for hours before a scheduled run finds it, and a check that has stopped can go unnoticed for 30 hours, or longer when the looks have stopped too.
- If GitHub gets slower and leaves 29 to 30 hours between two good runs, the alarm goes off though nobody stopped anything. The limit is `maxAgeMs` in the function.
- **Not tried yet:** the function has not run in AWS. Its requests leave from addresses that AWS's other customers use too, and they may use up GitHub's 60 requests an hour. Then a look fails, and six in a row send a false alarm. The runbook counts the failed looks a day after the deploy. If they are common, the alarm needs more looks in a row.
- The look trusts GitHub's answer. Someone who controls GitHub, or who can change the workflow on `main` so that it passes without comparing, isn't noticed.
- This alarm doesn't notice a change to the function, its schedule or the alarm itself in our AWS account. `FidantWatch`'s alarms email about such a call: "Fidant AWS code or box created" counts `UpdateFunction*`, `PutRule` and `PutTargets`, and "Fidant AWS write to an alarm, log or mail service" and "Fidant AWS write to a compute service" count the others (0087, 0195). Our own deploys set them off too, so a maintainer has to tell the two apart, and an alarm that is already in ALARM emails nothing for a further call (0087).
- This alarm emails only budget-alert@fidant.se, a mailbox on the domain that the check guards. `FidantWatch` also emails an address off the domain. Someone who controls the domain can keep this email from us, but as long as the check runs, it opens a public issue on GitHub, so they would have to stop that too.
- The first email can come right after the deploy, before the first look has run.
- It costs about $0.10 a month, for the alarm ([CloudWatch pricing](https://aws.amazon.com/cloudwatch/pricing/)). About 730 short runs a month are far below [Lambda's free million](https://aws.amazon.com/lambda/pricing/).
