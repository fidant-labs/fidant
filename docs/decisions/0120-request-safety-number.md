# 0120: The safety number on request links

- Status: Accepted
- Date: 2026-12-08
- Linear: FID-780
- Features: request

This record amends 0017 (`0017-check-number.md`), 0084 (`0084-request-page.md`), 0107 (`0107-request-forms.md`), 0112 (`0112-several-request-links.md`) and 0115 (`0115-request-choice-fields.md`): read the points of theirs that "Replacements" below lists with those replacements, from FID-780's merge. It changes nothing in what counts as a leak (see "Consequences").

## Context

- The send page can give a link a safety number (0017): six digits from the two DTLS certificate fingerprints of one connection, `checkNumber` in `packages/transfer/src/check.ts`. The recipient commits to its certificate before it sees the sender's, so someone in the middle gets one blind guess per connection, one in a million. A "Verification" toggle, "Link" or "Safety number", picks it per recipient when the link is added (0034, amending 0024). Swedish calls it "kontrollnummer".
- Both sides derive the number on every connection, check on or off: `info.checkNumber` in `packages/transfer/src/peer.ts`. The sender controller reports it to the sender (`check-number`) only for a link with the check on, and then the sender's click and the CHECK frames hold the file (0017).
- On a request, the requester's page, Request a file at `/request` (`/sv/be-om`), is the recipient side of each connection, so it commits first, as 0017 needs. The submitter is the sender: the submit page `/s/<link ID>#<key>` or `fidant submit` (0063, 0105).
- What the requester's page checks today: it pins the first sender key it accepts (0084 point 5), and an optional field takes the key fingerprint that the submitter's side shows, 22 characters (0084 point 6). While that field says "no match" or "incomplete", Download and Show stay off (`holdsFile` in `packages/transfer/src/request-pin.ts`). An empty field holds nothing back. Few people will type 22 characters read over the phone.
- What a comparison catches: someone who has the request link and submits first, or a request link swapped on its way to the submitter. With a swapped link the submitter sends to whoever swapped it, who can pass the file on to the real link. The requester's connection is then with that stranger, so its number and key fingerprint differ from the ones on the submitter's screen. The submitter's file has already gone to the stranger by then: nothing on the requester's side can stop that.
- How the submitter learns that the requester will compare a number:
  - The request link is `/s/<link ID>#<public key>`. Released CLIs and pages parse it strictly (`parseRequestLocation` in `packages/transfer/src/request.ts`), so a new part in it breaks them.
  - The requester's FORM frame, encrypted and sent on every attempt before the sender's META, carries `{"group": bool, "fields": [...]}` in 2048 bytes (0107 point 3, as 0115 amends it). `decodeFields` in `packages/transfer/src/form.ts` reads only `group` and `fields`, so released decoders ignore a key they don't know. `formFits` checks the longest FORM a form can make before the page makes a link (0115 point 2).
  - The CHECK frames of 0017 need a click on both sides. `fidant submit` refuses `--check`, because it has no menu to click in, and a CI job has nobody to click.
- 0017 says the number "is shown on screen and never sent, logged or stored". `fidant submit` usually runs in a CI job, whose stderr is a stored log. `fidant submit` already prints the job's key fingerprint there (0063).
- A request page can hold several links, each its own card and request, and "Nothing one card does reaches another" (0112 point 2). The send page shows a sender's numbers one at a time, in one native `<dialog>` that stays on one number until it is answered or put off, with its buttons off for 500 ms after each new number (`ARM_MS` in `apps/web/src/send/RecipientList.tsx`).
- FID-804 (record 0121, in flight) lets the request page take a one-person answer into memory without a Receive click. A hold on Receive alone would then hold nothing.
- `fidant request` (0106) is a second requester. It shows the sender key's fingerprint and no number.

## Options considered

### How the submitter learns that the number is wanted

| Option                                                 | For                                                                                                                                                                                 | Against                                                                                                                                               |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. A part of the request link                          | The submitter knows before it connects.                                                                                                                                             | Every released CLI and page refuses the new link.                                                                                                     |
| B. A key in FORM's JSON, `"number": true`              | Encrypted, sent on every attempt before META. Released CLIs and pages ignore it and still submit. No new frame and no `FRAME_VERSION` change. The worst form still fits 2048 bytes. | A released submitter shows no number, so the requester has nothing to compare with until the submitter upgrades. The worst FORM grows by 14 bytes.    |
| C. Always show the number on the submitter's side      | Nothing to send.                                                                                                                                                                    | Shows a number nobody asked for on every submission, and the requester's page still needs to know whether to ask.                                     |
| D. The CHECK frames of 0017, with clicks on both sides | The same flow as sending.                                                                                                                                                           | `fidant submit` runs unattended in CI and refuses `--check`. A new frame order on a request means a `FRAME_VERSION` change and a `MINIMUM_CLI` raise. |

### What the requester's page does with the number

| Option                                                         | For                                                                                             | Against                                                                   |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| E. Show it on the card, as information only                    | Least to build.                                                                                 | A number nobody must answer protects nothing: the file goes either way.   |
| F. Ask in a dialog and hold the file until "It matches"        | The same question as on the send page. The requester's own click guards what is saved or shown. | A requester who picked the number must answer it before Download or Show. |
| G. Hold the file, and also stop the submitter until both click | Catches a swapped link on the submitter's side too.                                             | It is option D: no CLI in CI can click.                                   |

### When the requester picks it

| Option                                     | For                                                              | Against                                                                          |
| ------------------------------------------ | ---------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| H. Per link, in step 2, with 0034's toggle | One control the send page already has. Each link keeps its kind. | One more control in step 2.                                                      |
| I. Per form, in step 1                     | Set once.                                                        | Every link of a form gets the same kind, and the form locks with the first link. |
| J. Always on for one-person links          | No control.                                                      | Every requester must compare, even when the link went by a channel they trust.   |

## Decision

Options B, F and H. The requester picks the safety number per one-person link. FORM tells the submitter to show it. The requester's page asks in a dialog and holds the file until "It matches".

1. **The same number as sending.** The number is 0017's: `checkNumber` of the connection's two DTLS fingerprints, which both sides already derive on every connection. The requester's page is the recipient side and commits first, so six digits give one blind guess per connection, as in 0017. No new derivation, frame or signaling message.
2. **The toggle.** Step 2 of `/request` gets 0034's toggle, "Verification", with "Link" and "Safety number" ("Länk" and "Kontrollnummer"), for a one-person link only. A group link has no toggle and no number. The toggle starts on "Link" and keeps its value between adds. Each card keeps the kind it was added with. While "Safety number" is chosen, a line under it says what the number does.
3. **FORM says so.** A Safety-number link's FORM JSON is `{"group": false, "number": true, "fields": [...]}`. A Link or group link's FORM has no `number` key and stays byte for byte as today. `decodeFields` reads a missing `number` as false and refuses one that isn't a boolean as an invalid form. `formFits` checks the longest FORM a form can make, the one-person FORM with `number`. The worst form of file and text fields is then 1960 bytes of JSON, within 2048. `FRAME_VERSION` stays 6.
4. **The submitter's side.** When FORM has `number`, the sender controller reports the connection's number (`check-number`) while that connection is still the link's. It asks for no click and starts no deadline: the requester does the comparing. The submit page shows "Safety number: ddd ddd" on its card beside the key fingerprint. `fidant submit` prints `Safety number: ddd ddd` on stderr once per connection, whether or not stderr is a terminal, so a CI job's log has it too. Its `Key fingerprint:` line stays. Without `number` neither shows a number.
5. **The dialog.** Once the data channel opens with a sender on a Safety-number link, the requester's page opens a native `<dialog>`, "Safety number for <link name>". It shows the number as `ddd ddd` and asks whether the sender sees the same number. Its buttons are "It matches", "It differs" and "Not now".
6. **The hold.** Download and Show, and Receive while the page has it, stay off until the requester says "It matches" for the current sender key. A fully matching pasted fingerprint also lets the file through. The number's hold joins the fingerprint's in one predicate, `holdsFile` in `packages/transfer/src/request-pin.ts`, so a wrong or partial pasted fingerprint still holds the file after "It matches". FID-804 (record 0121, in flight) may take a one-person answer into memory without a click. The number then holds its release, Download and Show, not the taking into memory.
7. **It differs.** "It differs" holds the file for that sender key. The card says the numbers differ and keeps a "Compare number" button to answer again. Decline and "Wait for a new sender" work as today (0084 point 5).
8. **Not now.** "Not now" or Escape closes the dialog and leaves "Compare number" on the card, which opens it again. The file stays held.
9. **A verdict belongs to one sender key.** The request secret, the signal key and the frame keys all come from the sender's key and the requester's private key, so every later connection with that key is with the same sender. "It matches" holds for that key on its later connections, and "It differs" too. On a Safety-number link, answering the number, "It matches" or "It differs", pins that sender key as the first Receive does, so another key is turned away until "Wait for a new sender" clears the pin; it then asks again. A connection that ends before an answer drops its number and closes the dialog if it showed it.
10. **Several links.** The page has one dialog for all its cards. It stays on one number until that number is answered or put off, or its connection ends. Then it shows the next unanswered number in card order. A new number or another link turns the buttons off for 500 ms again, as on the send page (`ARM_MS`). The dialog moves from `apps/web/src/send/RecipientList.tsx` to a component both pages share.
11. **The CLI.** `apps/cli` goes to 0.15.0, so that `fidant submit` prints the number. `MINIMUM_CLI` stays: FORM's layout keeps its meaning for released CLIs, which ignore `number` and still submit. The requester then gets the dialog, and the submitter has no number to read. `fidant request` shows no number: `apps/cli/src/parity.ts` lists that as a gap in `OTHER_GAPS`, with its Linear issue.

### Replacements

From FID-780's merge, read these points with these replacements.

| Record | Where it says                                                                                                 | Read                                                                                                                                            |
| ------ | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 0017   | "The number": "It is shown on screen and never sent, logged or stored"                                        | The same, except that `fidant submit` prints a request's number on stderr when FORM asks for it, which a CI job's log stores (0120 point 4).    |
| 0084   | Point 6: while the fingerprint result is "no match" or "incomplete", Download and Show stay off (`holdsFile`) | The same, and on a Safety-number link they also stay off until the requester says "It matches" for the current sender key (0120 points 6 to 9). |
| 0107   | Point 3, as 0115 amends it: FORM's JSON                                                                       | A Safety-number link's FORM also has `"number": true` (0120 point 3).                                                                           |
| 0112   | Point 2: "Nothing one card does reaches another"                                                              | The same, except that the cards share one safety-number dialog, which shows one number at a time (0120 point 10).                               |
| 0115   | Point 2: `formFits` checks the form "encoded for one person, the longer FORM by one byte"                     | `formFits` checks the form encoded for one person with `number`, the longest FORM (0120 point 3).                                               |

## Consequences

- A requester can check who submitted with six digits read over the phone, instead of a 22-character fingerprint. A stranger who submits first, or who passes on a file from a swapped link, shows the requester a number the real submitter doesn't have.
- How many guesses: each connection is one blind guess, one in a million. A verdict holds per sender key, and another key gets in only after the requester clears the pin with "Wait for a new sender" (0084 point 5) and then compares a new number. So every new guess costs a click and a comparison.
- Accepted gap: a request link swapped on its way to the submitter isn't caught on the submitter's side. The submitter never answers the number, so its file has gone to the stranger by the time the requester sees a wrong number. A sender-side confirmation is a follow-up Linear issue.
- `fidant submit` prints the number on stderr, CI logs included, and no other place. A number comes only from the connection's certificate fingerprints, which each connection makes fresh, and the requester committed to its certificate before the number could be known. Reading it later helps nobody guess another connection's number. It is not secret, so no exception is added or widened. `check-number`'s comment in `packages/transfer/src/sender-controller.ts` says the CLI prints it.
- `number` is inside FORM, AEAD ciphertext under keys from the request secret. The server, a relay and the request link never see it. FORM keeps its 2048 bytes, so frame sizes show nothing of the link's kind.
- A released `fidant submit`, 0.14.x or older, still submits to a Safety-number link. The requester still gets the dialog, and has nothing to compare it with until the submitter upgrades. The requester can still paste the fingerprint.
- `fidant request` lacks the number, as a listed gap, until its issue closes it.
- FID-780 says so in `docs/how-fidant-works.md` under "Requesting a file", "The safety number", the frames table and "Every path and its traces", in the `technical` text, the `/how/traces` explorer's text and `/how/cli`, in the same pull request.
- The e2e spec `apps/e2e/tests/request.spec.ts` covers "It matches", "It differs", "Not now" and "Compare number", the number on the submit page and in `fidant submit`, two links with one dialog at a time, and a Link with no dialog.
