# 0220: Stop a submission when a chosen file can't be read

- Status: Accepted
- Date: 2026-12-28
- Linear: FID-867
- Features: request

This record amends 0142 (`0142-picked-file-lost.md`), which stays Accepted, in its point 6, which left the submit page to an issue of its own. It changes nothing in what counts as a leak (0001 and the records that amend it): the submit page sends the server nothing it didn't send before.

## Context

- A file chosen on the submit page (`/s/`) can be changed, moved or deleted before it has arrived. 0142 measured that the browser may then refuse to read it, that a read repeated at once fails again, and that the error's name doesn't tell the cause.
- The page then said only that it couldn't read a file, and only when the checksum's read failed. Submit stayed on, and after Submit the page kept hosting the link, so the requester's page could connect, see an offer and fail at the first chunk, again and again.
- The submit page differs from the send page in three ways. It has one link, which it didn't make. It hosts a one-person request's link before Submit too, because the form arrives over it. And its form can hold several files, texts and picks, up to 10 fields, each with its own label.

## Options considered

- **Lock the link, as the send page does through the controller's `fileLost`.** The link would then stay dead until a click on Remove, for a page that has only the one link and a form to fill in again.
- **Clear the whole form.** It is the send page's rule once links exist, but here it throws away texts and files that are fine.
- **Do what Remove does, and empty only the field whose file is lost (chosen).** The submitter chooses one file and presses Submit again, on the same link and with the same key.

## Decision

1. **The first failed read is final,** as in 0142, through the same `watchReads`. There is no retry, and the error's name isn't looked at.
2. **Only the lost file goes.** Its field is emptied and says why under its label. Every other answer stays. Submit is off until the field has a file again.
3. **Before Submit** the page keeps a one-person request's link hosted. Nothing of an answer goes before Submit, so the requester's page can't be offered the lost file.
4. **After Submit** the submission ends as with Remove: the page stops hosting the link, closes the connection, takes step 2 away and says that the submission was stopped. A one-person request's link is then hosted again with the same key pair, to wait for the next Submit. A group's is hosted again at that Submit (0108). As after Remove, a yes to our relay is asked for again. A link that is used up (0157) isn't hosted again: the field then only asks for another file, and the notice at Submit says to reload the page.
5. **Submit is also off when the checksum failed for any other reason,** since a file without its checksum can't be delivered.

### What it amends

- 0142, Decision, point 6: "The submit page follows 0220."

## Consequences

- Nothing watches the disk, as in 0142. A file that is lost after its checksum was ready is noticed only when it is sent, so the requester's page may have seen the offer and part of the answer. On a one-person request, when the file had started to arrive, that page says the sender is no longer connected, and its user has to press "Wait for a new sender" before the next Submit reaches it.
- Firefox reads a rewritten file's new bytes with no error, so nothing stops the submission there (0142).
- `fidant submit` stops at its first failed read already (0101) and isn't changed.
- Checks: `apps/web/src/pages/submit/form-fill.test.ts`, and in `apps/e2e/tests/request.spec.ts` "a file deleted before Submit is asked for again under its label, and the other answers stay" and "a file deleted after Submit stops the submission, and the same link takes it once chosen again".
