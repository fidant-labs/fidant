# 0182: Warn before a relay's certificate expires

- Status: Accepted
- Date: 2026-12-26
- Linear: FID-184
- Features: relay, hosting

This record amends 0139 (`0139-relay-proves-its-name.md`) and 0163 (`0163-certificate-transparency-for-relay-names.md`): read the sentences that "Replacements" below lists with that replacement, from FID-184's merge.

## Context

- Every minute the server reads each relay's certificate over TLS, with Node's default checks. A certificate that has expired fails the read, so the relay goes down and "Fidant relay sto unavailable" mails the maintainers (0139). Nothing warns before that. By then no transfer gets a relay, since `sto` is the only one.
- Ubuntu 24.04's certbot renews 30 days before expiry and tries twice a day (0163, Context; 0013). So a certificate with under 14 days left has missed about two weeks of tries: the renewal fails, or the renewed certificate never reached coturn.
- The server already holds the certificate it reads. The relay alarms and the topic "Fidant relay", whose subscription is confirmed, are in `FidantApp`, and an alarm there can read a metric that a filter in `FidantSignal` makes from the server's log (0163).

## Options considered

- **A. The server logs the days left, and an alarm reads them (chosen).** One line a day for each relay, one metric filter and one alarm. It fires on what the relay serves, so it also sees a renewal that never reached coturn. It adds a log event and a field.
- **B. `/relay-status` shows the days left, and the relay cost cap's Lambda turns them into a metric.** No log line. But the Lambda takes only answers with exactly `id` and `up` (0015), so "Fidant relay status unreachable" goes off when the server's release lands before the Lambda's deploy, and the two have no fixed order.
- **C. The server logs a line only while under 14 days are left.** No metric in normal times. But then no line means both "renewed" and "expired or unreachable", so the alarm would mail OK when the certificate lapses.
- **D. Certbot on the box reports a failed renewal.** It needs a credential on the box and a change to `install.sh`, which replaces the box, and it says nothing when the box is what stopped.

## Decision

A.

- After each read that passes, the server compares the certificate's whole days left with the last number it logged for that relay. When they differ, the first read after a start included, it writes one `relay-cert` line with the relay's ID and `daysLeft`. That is about one line a day for each relay, and one at once after a renewal. A failed read writes nothing.
- `FidantSignal`'s metric filter turns the lines into the metric `RelayCertDaysLeft`, with the relay's ID as its dimension (`relayCertDays` in `apps/infra/src/config.ts`).
- `FidantApp`'s alarm "Fidant relay sto TLS certificate has under 14 days left", one for each relay in `relays`, reads the lowest value of each minute, and goes to ALARM at a value under 14 and back to OK at 14 or more. The number only falls until a renewal, so it doesn't flap. The lowest value of one minute, because a server that starts just before the number falls to 13 logs a 14 and then a 13: the highest value of a longer period would hide the 13, and the next line comes a day later.
- Missing data keeps the alarm's state. Without a line, as when the relay is down, it neither fires beside "Fidant relay sto unavailable" nor mails OK when the certificate lapses.

### Replacements

| Record | Where it says                                                                                                                                   | Read                                                                                                                                                                          |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0139   | The check, as 0163 replaces it: "It logs nothing itself; when the key the server keeps for a relay changes, the server writes one line (0163)." | It logs nothing itself. The server writes one line when the key it keeps for a relay changes (0163), and one when the certificate's whole days left change (0182).            |
| 0163   | The log and the alarm: "A failed read writes nothing, and nor does a check that keeps the same key."                                            | A failed read writes nothing. A check that keeps the same key writes no `relay-key` line, but a `relay-cert` line when the certificate's whole days left have changed (0182). |

## Consequences

- A maintainer has about two weeks to fix a renewal before the relay goes down, with the steps in `docs/runbooks/relay-box.md`.
- The line holds a relay's ID and a number that anyone can work out from the certificate the relay serves. It holds no trace of a transfer.
- It costs $0.10 a month for each relay's alarm and at most $0.30 for its metric.
- The merge changes `FidantSignal` (the filter) and `FidantApp` (the alarm), which `deploy-infra.yml` deploys, and the server, which `release.yml` releases. Neither deploy changes the task definition or the relay box. The order doesn't matter: a line written before the filter exists is not counted, and the next one comes within a day.
- A new alarm has no data until the first line it counts, and then goes to OK, which mails once. That mail shows that the whole path works.
- A server that is down, or a relay that is down for days, logs no days left. "Fidant relay status unreachable" and "Fidant relay sto unavailable" report those.
- A relay that isn't in `relays` in `apps/infra/src/config.ts` gets the log line but no alarm, as for its other alarms (0139).
- From 2028-02-16 Let's Encrypt's certificates last 45 days (0163, Context). A certbot that renews at a third of the lifetime, as from 4.0.0, then renews at 15 days left, one day before this alarm. Lower the threshold before a box gets such a certbot.
