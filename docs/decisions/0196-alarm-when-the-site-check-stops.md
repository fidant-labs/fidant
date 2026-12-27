# 0196: An alarm when the check of fidant.se has stopped

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1000
- Features: hosting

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
| **A. Keep GitHub's pace, alarm after 24 hours** | Nothing new to run. More than three times the longest gap | A check that has stopped goes unnoticed for a day                       |
| **B. Keep GitHub's pace, alarm after 12 hours** | Notices sooner                                            | False alarms are likely: the longest of only five gaps was over 7 hours |
| **C. Start the check from AWS every hour**      | A run every hour, and a short limit                       | It needs a GitHub key stored in AWS, which can start workflows here     |

Which runs count:

| Option                  | For                           | Against                                                                                    |
| ----------------------- | ----------------------------- | ------------------------------------------------------------------------------------------ |
| **Scheduled runs only** | Sees a schedule that has died | A good run after a release doesn't count                                                   |
| **Every run**           | Fewer false alarms            | Releases hide a dead schedule until a quiet day, which is when nothing else runs the check |
