Read by the `fidant-workflow:database-optimizer` agent as its repo notes, as this file stands at the merge base.

## Fidant specifics

The store is DynamoDB.

- What gets stored: the Invariants section of `AGENTS.md` and the exceptions `docs/invariant-exceptions.md` lists say what may be stored. Outside those places, no table, attribute, index or captured request holds file content, file names or file metadata (size, type, timestamps of the file itself). Read that file as it stands at the merge base, like `AGENTS.md`: `mb=$(git merge-base HEAD origin/main) && git show "$mb:docs/invariant-exceptions.md"` (if the merge base is empty, stop and report); when it is missing there, the exceptions listed in the merge base's `AGENTS.md` Invariants apply instead.
- Keys: no key, key fragment or anything a key can be recovered from is stored. The server key half is stored only in the `serverHalf` attribute of `key_halves` (0004).
- Audit log: no code path updates or deletes items in `audit_events`, `audit_anchors` or `audit_proofs`. Writes are conditional `PutItem` with `attribute_not_exists`, and the app's IAM policy denies updates, deletes and table changes on those three tables (0003). `audit_pending` is the one audit table the app may delete from, and only with a condition on its token. Do not weaken the hash chain or the anchors.
- `key_halves` and `receipts`: IAM denies updates, deletes and table changes, the same actions as on the audit tables, and TTL stays off (0004). Deleting at expiry runs under its own role (FID-29).
- Integrity: `ConditionExpression`, never a read followed by a write. Values go in `ExpressionAttributeValues`. Reads use `GetItem` or `Query`, never `Scan` on a request path; use `BatchGetItem` or `TransactWriteItems` where they fit.
- Schema: tables and indexes are created in CDK (FID-54) and in the local stack the same way.
- Tests and demos run against DynamoDB Local with no internet, and the code uses no feature it lacks. It ignores IAM, so check IAM rules on the policy document.
- Never run a call that writes. Reads against a DynamoDB Local that is already running are fine.
