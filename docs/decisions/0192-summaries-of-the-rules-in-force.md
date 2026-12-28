# 0192: A summary of the rules in force for a feature

- Status: Accepted
- Date: 2026-12-28
- Linear: FID-729
- Features: agents

## Context

- An agent that works on a feature reads the records whose `Features:` line names it, and works out which later ones amend which earlier ones. For `signaling` that was 21 records and about 80,000 words when the first summary was written, and is 23 records on 2026-12-28.
- Some rules of a feature are in records that don't name it. 0181 (`0181-show-a-route-only-when-known.md`) changes when a transfer gets the resume tokens of 0033, and its `Features:` line doesn't have `signaling`.
- An accepted record is never rewritten (`README.md` in this folder), so a summary goes stale when a new record changes a rule.
- 56 records were added in the 14 days before 2026-12-28. FID-793 moved the lists of records out of `docs/features.md`, because pull requests that each added a record met in the same lines.
- Amendments are prose, so a script can't merge them. A person or an agent writes each summary.

## Options considered

| Option                                                                                                                    | For                                                                                                                                                   | Against                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. A summary per feature, with a header that lists its records and a hash of each, as FID-729 asked                       | Also catches an edit of a merged record                                                                                                               | Such edits are nearly always the status line, so the hash would hardly ever find a changed rule. The list is a line that every pull request with a new record edits, as before FID-793                                                 |
| B. A summary whose text links the record behind each rule, and a test that compares those links with the records in force | A new record of the feature fails the test until someone has written it in. No second list to keep. The link is where a reader needs it               | The test sees a link, not whether the rule beside it is right                                                                                                                                                                          |
| C. No summary                                                                                                             | Nothing to keep up to date, and nothing that can be wrong                                                                                             | Each session reads the records again, or skips some                                                                                                                                                                                    |
| D. Point agents at `docs/how-fidant-works/`                                                                               | Already states many of the same limits and rules, some with their records, and every change to security or data flow updates it. Nothing new to write | Explains to readers what the system does, and mixes the rules with that explanation: the two files that cover most of signaling have about 16,000 words. Doesn't say what is decided but not built, and no test ties it to the records |

## Decision

Option B, tried on one feature, `signaling`.

- `docs/features/<id>.md` holds the rules in force for the feature with that id, grouped by topic, each with a link to the records it comes from. It says what is decided but not built, and which records add no rule. When it differs from a record, the record wins.
- `apps/e2e/src/features.test.ts` checks each summary that exists: its name is an id in `docs/features.md`, it links every record that is not superseded and names that id, and it links no superseded record. A feature without a summary passes.
- A pull request that adds a record to a feature with a summary writes the record's rules into it. One that accepts a Proposed record updates the summary too, because the rules move out of "Proposed records". Agents read the summary first, and open a record for its reasons, before changing a rule, or when the code and the summary differ (`AGENTS.md`, "Finding decisions").

The first version of the summary was reviewed against its 21 records and the code. The reviewers found 3 rules wrong or incomplete, 7 missing and 1 with the wrong record, although the test passed. That is why the trial covers one feature.

The other 14 features wait. The maintainers decide about them once five issues that touch signaling have been built with this summary, from three things:

1. Whether a rule in it turned out wrong, or a missing one led to a wrong change.
2. Whether the sessions opened only the few records they needed, or read most of the 23 anyway.
3. How long the edit took in each pull request that added a signaling record.

If the summary was wrong in a way that mattered, or the records were read anyway, `docs/features/` and its test are deleted.

## Consequences

- An agent that works on signaling starts from about 2,700 words instead of more than 80,000.
- **A summary can be wrong without a test noticing.** The test checks only that each record is linked. A misread rule stays until a reader compares it with the record or the code, so whoever changes a rule still opens its record.
- **A record that changes a rule of the feature without naming it in `Features:` isn't caught either.** 0181 is one: the summary links it only because its author looked for it.
- A limit that changes has one more copy that is kept by hand, beside the code, its record and `docs/how-fidant-works/`, and no test compares the summary's numbers with the code.
- The test doesn't notice when a Proposed record is accepted, because the summary links it already.
- Each new record of a feature with a summary costs an edit there, and two such pull requests can meet in the same lines.
- A summary and a new record that merge close together, each from its own pull request, can leave `main` with a failing test until the record is written in.
