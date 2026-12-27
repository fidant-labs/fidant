# 0192: A summary of the rules in force for a feature

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-729
- Features: agents

## Context

- `docs/features.md` leads from a feature to its decision records through each record's `Features:` line (FID-727, FID-793). An agent then reads those records and works out which later ones amend which earlier ones.
- For `signaling` that is 21 records and about 80,000 words, 25,000 of them in 0023 (`0023-hosting-off-the-box.md`), which is mostly about hosting. The 15 features together come to close to a million words.
- Some rules of a feature are in records that don't name it. 0181 (`0181-show-a-route-only-when-known.md`) changes when a transfer gets the resume tokens of 0033, and its `Features:` line doesn't have `signaling`.
- An accepted record is never rewritten (`README.md` in this folder). A decision changes through a new record, so what goes stale in a summary is what a new record changes.
- 56 records were added in the 14 days before 2026-12-28. FID-793 moved the lists of records out of `docs/features.md` because pull requests that each added a record met in the same lines.
- Amendments are prose, so a script can't merge them. A person or an agent writes each summary.

## Options considered

| Option                                                                                                                    | For                                                                                                                                     | Against                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. A summary per feature, with a header that lists its records and a hash of each, as FID-729 asked                       | Also catches an edit of a merged record                                                                                                 | Such edits are nearly always the status line, so the hash would hardly ever find a changed rule. The list is a line that every pull request with a new record edits, as before FID-793 |
| B. A summary whose text links the record behind each rule, and a test that compares those links with the records in force | A new record of the feature fails the test until someone has written it in. No second list to keep. The link is where a reader needs it | The test sees a link, not whether the rule beside it is right                                                                                                                          |
| C. No summary                                                                                                             | Nothing to keep up to date, and nothing that can be wrong                                                                               | Each session reads the records again, or skips some                                                                                                                                    |
