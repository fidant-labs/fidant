# Frames

`packages/transfer/src/frames.ts`

```
frame  = header(10) ‖ body
header = version(1) = 6 ‖ kind(1) ‖ seq(8, u64 big-endian)   plaintext, and the AES-GCM additional data
body   = AES-GCM(file key, iv, aad = header), 16-byte tag
iv     = direction(1: 0 sender, 1 recipient) ‖ 00 00 00 ‖ seq(8)
```

| Kind | Name | From | Body |
| --- | --- | --- | --- |
| 0 | INIT | sender | transfer ID (16), in clear, the only unencrypted frame |
| 1 | META | sender | exactly 1,024 bytes: length(2) ‖ JSON `{name, size, type, chunkSize, from}` ‖ zeros |
| 2 | CHUNK | sender | exactly `chunkSize` bytes of file, zero-padded after the end of the file |
| 3 | END | sender | SHA-256(32) ‖ size(8), of the whole file |
| 4 | CHECK | sender | 1 byte: 1 the safety number matches, 0 it differs |
| 16 | ACCEPT | recipient | offset(8, u64): the CHUNK bytes the recipient already holds, a multiple of `chunkSize`, 0 for a new transfer |
| 17 | RECEIPT | recipient | SHA-256(32) the recipient computed |
| 18 | DECLINE | recipient | empty |
| 19 | CREDIT | recipient | granted(8, u64): how many CHUNKs in all the sender may send in this attempt |
| 20 | CHECK | recipient | 1 byte: 1 the safety number matches, 0 it differs |
| 21 | FORM | recipient | exactly 2,048 bytes: length(2) ‖ JSON `{"group": boolean, "number": true, "from": "<name>", "fields": [[kind, label], ...]}`, with `number` only on a link that asks for the safety number (0120), `from` only when the requester gave a name (0145), a choice field as `["choice", label, multi, [option, ...]]` ‖ zeros; only on a request |

- Sequence numbers start at 0 in each direction. A reader accepts only the next one, and stops for good after any failure, so a dropped, reordered, repeated or altered frame ends the transfer.
- The two directions use different nonces because the direction is in the IV.
- Changing INIT changes the derived key, so META then fails to decrypt. Replaying a recorded INIT and META into a later attempt fails the same way, because that attempt's new attempt ID gives the recipient a different key, and the recipient sends nothing back.
- Each kind has a fixed direction and body size range; anything else is rejected.
- The order is INIT, CHECK when the safety number is on, then on a request FORM (the recipient's frame with seq 0), then META, then ACCEPT, CREDIT, CHUNKs, END and RECEIPT. On a request the recipient, the requester's page or `fidant request`, sends FORM on every attempt, and the sender waits for it: any other frame in its place is a protocol error. A transfer to a recipient link never has FORM, and a sender there treats one as a protocol error (0107).
- Version 2 added CREDIT, version 3 added the attempt ID to the file key's salt, version 4 gave ACCEPT its offset, version 5 added FORM, and version 6 made FORM's JSON an object that also says whether the request is a group's (0108). FORM's `number` (0120) kept version 6: a decoder from before it ignores the key, a FORM without it is byte for byte as before, and the longest FORM with it still fits 2,048 bytes. Its `from` (0145) kept it too, in the same way, except that a long name can make a form too long, and then no link is made (see "Requesting a file"). The version marker carries the frame version too (see "Connecting the two browsers"), so it goes up for any change that breaks frames or signal payloads. The marker is itself sealed, so a change to the signal key, its HKDF info or additional data, or the seal layout makes it unreadable: the check can't catch that, and on a send link both sides then say that the link is wrong, as for a link with another key (see "Retries and failures"). A browser rejects a frame of any other version as an unknown version, INIT included, so both pages must run the same version. Pages with the version check compare versions before they connect. A page that sends no marker counts as version 3, so a page with the check stops before the offer and no frame passes between them. A frame of another version can still arrive when a page's marker doesn't match its frames, for example a marker forged by the holder of the signal key: it fails at INIT on the recipient's side, before any key is derived, and the sender sees only the connection close. A recipient's page with the check then says which page needs a reload, as for a version marker. A recipient's page from before the check shows the same message as for unreadable data.
