# 0119: Request form templates

- Status: Accepted
- Date: 2026-12-08
- Linear: FID-745
- Features: request

This record amends 0115 (`0115-request-choice-fields.md`) point 9, which said the template link would describe a form with FORM's field tuple.

## Context

- FID-745 asks that a requester who asks for the same things again, such as onboarding documents, doesn't build the form each time. Done when a requester can save a form, pick it later and get a new request link with the same fields. Its open questions: where templates are stored, and whether a team can share one.
- The request page, Request a file at `/request` (`/sv/be-om`), builds the form in step 1 (0107, 0109, 0115). Step 2 makes links for it, each picking One person or A group (0112 point 1). A new request starts from an empty form.
- A field is `{ kind: "file" | "text", label }` or `{ kind: "choice", label, multi, options }` (`packages/transfer/src/form.ts`). A label or option is 1 to 60 characters and passes `isLabel`. A form has up to 10 fields, a choice field 1 to 50 options with no two the same, and the whole form must fit FORM's 2048 bytes (`formFits`, 0115 point 2).
- In FORM, a field is a tuple: `[kind, label]`, or `["choice", label, multi, [option, ...]]` (0115 point 2). 0115 point 9 said FID-750's template link would reuse that tuple.
- FID-750 asks that an AI that has never heard of Fidant, with no tools, not even a shell, can turn a list such as a menu into a request: it writes a link, and the user opens it and checks the fields. FID-750 documents the format publicly, with a version, so a later change doesn't break links agents already make. It sets two rules: the fields live in the fragment, never the query string, and the page parses the fragment as untrusted input, caps its length and shows the fields for the requester to check before it makes a request link.
- The server keeps no user data. Labels and options are the requester's own text, and travel only inside the encrypted FORM frame and in the two sides' memory (0107 point 13, 0115 point 10). A browser never sends a URL's fragment to the server, so the CDN and the server never see one.
- Anyone can write a link to `/request`. The page can't tell a link the requester saved from one a stranger wrote.

## Options considered

### Where a template is kept

| Option                          | For                                                                                                                                       | Against                                                                                                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A list in the browser's storage | Templates are picked from a list on the page. Nothing to copy.                                                                            | Lost with the browser's data or in a private window. Kept only in one browser, so not shared with a team. An AI can't make one. A list to name, rename and delete.     |
| A template link                 | The link is the template: the requester bookmarks it or shares it with a team. An AI can write one. Nothing stored, so nothing to manage. | The requester keeps the link. Anyone who reads the link reads the labels and options. Anyone can write one, so the page checks it and the requester checks the fields. |
| Both                            | A list on the page, and links to share.                                                                                                   | Both costs. Two ways to do one thing.                                                                                                                                  |

### How the fields are encoded

| Option               | For                                                                                                                                                                                      | Against                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| JSON in base64url    | No characters to escape. The link looks opaque.                                                                                                                                          | An AI with no tools can't reliably encode base64 by hand. Nobody can read the link before opening it. |
| Percent-encoded JSON | Readable, and an AI writes it as plain text. A browser percent-encodes quotes, spaces and non-ASCII in a typed fragment on its own, so one decode reads a raw and an encoded link alike. | A raw `%` must be written `%25`. The link is longer once encoded.                                     |

### The shape of a field

| Option                                              | For                                                                                                                         | Against                                                                                                                                                           |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FORM's tuples, as 0115 point 9 said                 | One format: the same encoder and decoder as FORM. Shorter.                                                                  | Positional: an AI must remember that the third item of a choice is `multi` and the fourth its options. A missing or swapped item reads as another field or fails. |
| Named objects (`kind`, `label`, `options`, `multi`) | Each value says what it is, so an AI or a person writes and reads it without the order. `multi` can be left out when false. | A second format next to FORM, mapped to the same `Field` and checked by the same rules. Longer.                                                                   |

### Where the version goes

| Option                                   | For                                                                  | Against                                                                                 |
| ---------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| In the fragment's key, such as `#t1=`    | The page sees the version before it parses.                          | One more thing an AI must get right outside the JSON. A new key for each version.       |
| In the JSON, `{"v": 1, "fields": [...]}` | One JSON object to describe and to check against a schema (FID-750). | The page parses before it knows the version, which costs nothing within the length cap. |

### Whether the template holds One person or A group

| Option | For                                                                                | Against                                                                                                                       |
| ------ | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| In     | One link makes the same kind of request each time.                                 | One person or A group is picked per link in step 2 (0112 point 1), not per form, so the template would carry a step-2 choice. |
| Out    | A template is a form, as step 1 builds it. The requester picks per link, as today. | The requester picks One person or A group each time.                                                                          |

## Decision

A template link. The link is the template: `/request#t=` followed by a percent-encoded JSON object with a version and the fields as named objects. The page reads it as untrusted input, all or nothing, and fills step 1 with its fields for the requester to check. Nothing is stored.

1. **The link is the template.** The requester saves a form by copying its template link and keeping it: a bookmark, a note, a chat with a team. Opening it fills step 1 with the same fields. There is no list in the browser's storage.
2. **The path.** `/request#t=<JSON>`. The Swedish page, `/sv/be-om`, reads it the same way, and the redirect to it keeps the fragment (`apps/web/src/prepaint.js`), so a copied link always uses `/request`. No new public path. The `/s` paths are submit pages and have nothing to do with templates.
3. **The format.** `{"v":1,"fields":[...]}`, where each field is a named object:
   - `{"kind":"file","label":"..."}` or `{"kind":"text","label":"..."}`;
   - `{"kind":"choice","label":"...","options":["...", ...],"multi":true}`, where `multi` may be left out and defaults to false.

   `options` belongs to a choice field only. A key the page doesn't know is ignored, so a writer that adds one still gets a working link. A `kind` the page doesn't know makes the link invalid.
4. **The version.** `v` sits inside the JSON and must be 1. A change of meaning gets `v` 2, so links already made keep working.
5. **The encoding.** Plain JSON, percent-encoded, not base64url. A browser percent-encodes quotes, spaces and non-ASCII in a typed fragment on its own, and the page decodes the fragment once with `decodeURIComponent`, so a link written by hand and one fully encoded read alike. A raw `%` not followed by two hex digits makes the decode fail, and the link is invalid.
6. **The cap.** `MAX_TEMPLATE_LENGTH`, 8192 characters of the fragment, checked before anything is decoded.
7. **All or nothing.** The page caps, decodes, parses, maps each object to the `Field` that FORM uses (`packages/transfer/src/form.ts`) and checks the fields with FORM's own rules: `isLabel` for each label and option, 1 to 50 options with no two the same, up to 10 fields, and `formFits` for the whole form. Any failure makes the whole link invalid. An invalid link leaves the form empty, and one line says the template link can't be read.
8. **Fields only.** A template holds the fields, as step 1 builds them, not the One person or A group pick, which stays a choice per link in step 2 (0112 point 1).
9. **Using it.** The fields fill step 1 for the requester to check before Continue. Request another file starts again from the template's fields. `#t=` stays in the address bar, so a reload or a bookmark keeps working.
10. **Copying it.** Step 1 has a button that copies the current form as a template link: the page's origin, `/request#t=` and `encodeURIComponent` of the JSON. It writes `options` only for a choice field and `multi` only when it is true, so the link stays short.
11. **Where the code lives.** The encoder and parser live in `packages/transfer`, beside FORM's rules, so FID-759, which lets `fidant request` compose a form, can take the same JSON later.
12. **The public format.** FID-750 documents the format publicly, for an AI with no tools to write by hand, including that a `%` is written `%25` and a space `%20`.
13. **The leak model.** No exception is added or widened. A template link carries labels and options, which are the requester's own text and none of 0001's classes: no file content, file name, file metadata or key. It holds no request secret, so it can't open a request. Its JSON is in the fragment, which a browser never sends to the CDN, the server or in a `Referer`, so it reaches no infrastructure, as 0107 point 13 requires of a label. 0107 point 13 says a label never reaches the request link, and that still holds: the template link is a separate link.

### Replacements

| Record | Where it says                                                                                                                   | Read                                                                                                                                                                                |
| ------ | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0115   | Point 9: "FID-750's template link describes a form with the same field tuple, so it can hold a choice field with no new format" | FID-745 builds the template link, and it describes a form with named objects, not FORM's tuples, so that an AI can write one by hand. It holds choice fields (0119 points 3 and 7). |

## Consequences

- A requester who asks for the same things again opens a saved link instead of building the form, and shares it with a team by sharing the link.
- An AI, or anyone, can write a template link. The page can't tell it from one the requester saved, so the requester checks the fields before making a request link.
- The labels and options sit in the address bar, the browser's history, bookmarks and wherever the link is shared or kept: a chat, a note, an agent's transcript. Anyone who reads the link reads them. A requester who doesn't want that builds the form by hand.
- A template link stays readable, but a writer must encode a `%`, and the encoded link is longer.
- A form changed after its link was copied needs a new copy; an old link keeps the old fields.
- `fidant request` takes no template link until FID-759; `apps/cli/src/parity.ts` says so in FID-759's gap. It is a request-side gap, so `apps/cli`'s version and `MINIMUM_CLI` stay.
- `docs/how-fidant-works.md`, the `technical` text and the traces explorer's text describe the template link and its traces.
