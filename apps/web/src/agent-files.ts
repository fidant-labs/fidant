// The files the build writes for AI agents (FID-747, FID-750): the agent section of /llms.txt,
// the template link's format at /request-template.txt and its JSON Schema at
// /request-template.schema.json. English only, plain text, so an agent with no tools reads them.
// The numbers come from form.ts, and agent-files.test.ts checks the example against
// parseTemplate and the schema, so the text can't drift from the parser.

import {
  type Field,
  MAX_FIELDS,
  MAX_LABEL_LENGTH,
  MAX_OPTIONS,
  MAX_TEMPLATE_LENGTH,
  templateFragment,
} from "@fidant/transfer/form";
import { ORIGIN } from "./site-files.ts";

export const TEMPLATE_DOC = "request-template.txt";
export const TEMPLATE_SCHEMA_FILE = "request-template.schema.json";

/** The example in the format doc: a short lunch menu as a form. */
export const TEMPLATE_EXAMPLE: readonly Field[] = [
  { kind: "text", label: "Your name" },
  {
    kind: "choice",
    label: "Main course",
    multi: false,
    options: ["Fish soup", "Chicken curry", "Falafel bowl"],
  },
  { kind: "choice", label: "Extras", multi: true, options: ["Bread", "Salad", "Coffee"] },
];

/** The example as a link, as the request page's copy button writes it. */
export const TEMPLATE_EXAMPLE_LINK = `${ORIGIN}/request${templateFragment(TEMPLATE_EXAMPLE)}`;

const label = { type: "string", minLength: 1, maxLength: MAX_LABEL_LENGTH };

/**
 * The template's JSON, before percent-encoding (0119 point 3). It can't say two rules the page
 * also checks: no control characters in a label or option, and the whole form fitting 2048 bytes.
 */
export const TEMPLATE_SCHEMA = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: `${ORIGIN}/${TEMPLATE_SCHEMA_FILE}`,
  title: "Fidant request template",
  description: `The JSON after #t= in ${ORIGIN}/request#t=..., before percent-encoding. Format: ${ORIGIN}/${TEMPLATE_DOC}`,
  type: "object",
  required: ["v", "fields"],
  properties: {
    v: { const: 1 },
    fields: {
      type: "array",
      minItems: 1,
      maxItems: MAX_FIELDS,
      items: {
        oneOf: [
          {
            type: "object",
            required: ["kind", "label"],
            properties: { kind: { enum: ["file", "text"] }, label },
          },
          {
            type: "object",
            required: ["kind", "label", "options"],
            properties: {
              kind: { const: "choice" },
              label,
              options: {
                type: "array",
                minItems: 1,
                maxItems: MAX_OPTIONS,
                uniqueItems: true,
                items: label,
              },
              multi: { type: "boolean", default: false },
            },
          },
        ],
      },
    },
  },
} as const;

const exampleJson = JSON.stringify({
  v: 1,
  fields: [
    { kind: "text", label: "Your name" },
    {
      kind: "choice",
      label: "Main course",
      options: ["Fish soup", "Chicken curry", "Falafel bowl"],
    },
    { kind: "choice", label: "Extras", options: ["Bread", "Salad", "Coffee"], multi: true },
  ],
});

/** /request-template.txt: how to write a template link by hand. */
export function templateDoc(): string {
  return `# Fidant request template links

A template link opens Fidant's Request a file page with a form already filled in. Write one to turn a list, such as a menu, into a request: the user opens the link, checks the fields, and makes request links to send to the people who should answer. Each person who opens a request link fills in the form and sends the answers, and any files, encrypted, straight to the user's open page.

You need no account, install or tool. Write the link as text.

## The link

${ORIGIN}/request#t=<JSON, percent-encoded>

The JSON goes after #t= in the fragment, never in a query string (?): a browser doesn't send the fragment to any server.

## The JSON

{"v":1,"fields":[<field>, ...]}

- "v" is the format's version and must be 1. A later version gets a new number, so links made for version 1 keep working.
- "fields" holds 1 to ${MAX_FIELDS} fields, in the order the form shows them. Each field is one of:
  - {"kind":"file","label":"..."}: asks for one file.
  - {"kind":"text","label":"..."}: asks for a text.
  - {"kind":"choice","label":"...","options":["...", ...]}: asks to pick one option. Add "multi":true to let them pick several.

## Limits

- A label or option is 1 to ${MAX_LABEL_LENGTH} characters, on one line, with no control characters. An emoji can count as two.
- A choice field has 1 to ${MAX_OPTIONS} options, no two the same.
- The whole form must fit in 2048 bytes as the page encodes it. Long options in several choice fields can pass the other limits and still not fit.
- The part after #t= is at most ${MAX_TEMPLATE_LENGTH} characters.
- Keys the page doesn't know are ignored. A "kind" it doesn't know makes the link invalid.

The page reads the link all or nothing. If anything breaks a rule, it shows an empty form and says the template link can't be read.

## Percent-encoding

Encode the JSON as JavaScript's encodeURIComponent does. By hand, at least:

- % becomes %25 (do this first)
- a space becomes %20
- " becomes %22
- # becomes %23
- & becomes %26

Letters, digits and - _ . ! ~ * ' ( ) may stay. Encode { } [ ] : , as %7B %7D %5B %5D %3A %2C so chat apps and editors keep the whole link clickable. Non-ASCII text, such as å or é, is encoded as its UTF-8 bytes (é is %C3%A9); a browser also accepts it unencoded.

## Example

A lunch menu: a name, one main course, and any extras.

The JSON:

${exampleJson}

The link:

${TEMPLATE_EXAMPLE_LINK}

## What the user sees

The page fills step 1 of the form with these fields. The user checks them, can change them, and presses Continue to make request links. Anyone can write a template link, so tell the user to check the fields before they make request links. The link holds no key and opens no request by itself. Anyone who reads the link reads its labels and options.

## Check your JSON

JSON Schema: ${ORIGIN}/${TEMPLATE_SCHEMA_FILE}
`;
}

/** The section of /llms.txt that tells an AI agent how to use Fidant for a user. */
export function agentSection(): string {
  return `## For AI agents

Fidant sends files and secret texts end-to-end encrypted, straight from the sender's device to each recipient's browser, or through a relay that can't read them. Nothing is stored: a link works only while the sender's page, or the CLI, is still running, so a recipient who opens it later gets nothing. Tell the user this.

### Sending a file for a user

- If the user is at a browser, send them to ${ORIGIN}/send: they pick the file and share the links themselves. Their tab must stay open until each recipient has the file.
- If you have a shell on the user's computer, use the Fidant CLI. Install it with Homebrew: brew install fidant-labs/tap/fidant. An older install stops at once when the site needs a newer version, and says so: update it with brew upgrade fidant. Documentation: ${ORIGIN}/apps/cli and ${ORIGIN}/how/cli.

The CLI keeps running until every recipient has taken the file, and waits up to 10 minutes (--wait <minutes>) for each one to start. Most agent shells time out sooner, so:

1. Run it in the background, with one --to for each recipient and the links written to a file:
   fidant send --to Anna --to Ben menu.pdf --print-links > links.tsv 2> fidant.log < /dev/null &
   --print-links writes only into a pipe or a file, never onto a terminal. If links.tsv stays empty, fidant.log says why.
2. Read the file once it has a line for each --to: one line per recipient, the name, a tab and that recipient's link. Each link works once, for whoever opens it first.
3. Give each link only to its recipient, and keep the CLI running until it exits. Exit status 0 means every checksum matched; 124 means someone didn't start before --wait ran out.

Each link holds its key, so whoever reads it can get the file. Links you read pass through your transcript and your model provider: when that matters, let the user run the command and share the links.

### Asking a person for a file or answers

- Send the user to ${ORIGIN}/request (Request a file). They build a form, make request links and keep the page open while people send.
- To fill that form for them, such as turning a menu into a lunch order, write a template link: ${ORIGIN}/${TEMPLATE_DOC}. It needs no tools.
- With a shell, fidant request [<folder>] prints a request link, receives one file on it and saves it in the folder.

### More

- How Fidant works: ${ORIGIN}/how
- The CLI: ${ORIGIN}/how/cli`;
}
