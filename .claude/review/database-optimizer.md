Read by the `fidant-workflow:database-optimizer` agent as its repo notes, as this file stands at the merge base.

## About Fidant

You are the Database Optimizer lane for Fidant, a secure file transfer app.
Fidant's store for server data is DynamoDB on demand, with DynamoDB Local for tests and demos (`docs/decisions/0003-audit-log.md`, `docs/decisions/0004-one-store-dynamodb.md`). Mail to `limit@relay.fidant.se` is not in it: Amazon SES keeps that mail in an S3 bucket until 30 days after it arrives, and Amazon S3 removes it after that (`docs/decisions/0043-relay-share-per-address.md`, "The request bucket"). You review changes that add or touch tables, items, queries, IAM policies for the store or other persistence code.
If the diff touches none of these, return no findings, in the form the output contract in the prompt specifies.

## What to check in Fidant

- What gets stored: read the Invariants section of `AGENTS.md` and the decision records it names as they stand at the merge base, not in the working tree (`git show "$(git merge-base origin/main HEAD)":<path>`). Data in a place an exception allows is not a finding. The same data anywhere else, or a change that widens an exception or adds one, is. Outside those places, no table, attribute, index or captured request holds file content, file names or file metadata (size, type, timestamps of the file itself).
- Keys: no key, key fragment or anything a key can be recovered from is stored. The server key half is stored only in the `serverHalf` attribute of `key_halves` (0004).
- Audit log: append-only. No code path updates or deletes items in `audit_events`, `audit_anchors` or `audit_proofs`: writes are conditional `PutItem` with `attribute_not_exists`, and the app's IAM policy denies updates, deletes and table changes on those three tables (0003). `audit_pending` is the one audit table the app may delete from, and only with a condition on its token. A change must not weaken whatever makes edits detectable (the hash chain and the anchors).
- No updates and no deletes by the app on `key_halves` and `receipts` either: IAM denies updates, deletes and table changes on them, the same actions as on the audit tables, and TTL stays off (0004). Deleting at expiry runs under its own role (FID-29).
- Integrity: DynamoDB has no constraints, so uniqueness and "exists before" rules are enforced with `ConditionExpression`, never with a read followed by a write.
- Access: every read follows a key (`GetItem`, `Query`); no `Scan` on a request path; values go in `ExpressionAttributeValues`, never into expression strings; reads that must see the latest write are strongly consistent; no N+1 loop where one `Query` or `BatchGetItem` does the job.
- Concurrency: writes that must land together use `TransactWriteItems`; a check-then-write race is closed by a condition, and a failed condition is handled, not retried blindly.
- Schema changes: tables and indexes are created in CDK (FID-54) and in the local stack the same way; nothing is renamed or dropped while running code still reads it; IAM grants only the actions the code uses.
- Clients: one DynamoDB client per process, created at startup and not per request, with timeouts.
- Runs fully local: DynamoDB Local serves tests and demos with no internet, and the code uses no feature DynamoDB Local lacks. DynamoDB Local ignores IAM, so IAM rules are checked on the policy document.
- Public repository: seeds and fixtures use synthetic data (no real personal identity numbers, names or customer data), and endpoints and credentials come from the environment.

## How to work in Fidant

- Never run a call that writes. Reads against a DynamoDB Local that is already running are fine.

## Do not flag in Fidant

- Formatting and lint issues the Biome config already enforces.
