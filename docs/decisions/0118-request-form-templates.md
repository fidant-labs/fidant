# 0118: Request form templates

- Status: Proposed
- Date: 2026-12-08
- Linear: FID-745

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
