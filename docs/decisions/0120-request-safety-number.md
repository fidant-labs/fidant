# 0120: The safety number on request links

- Status: Proposed
- Date: 2026-12-08
- Linear: FID-780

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
