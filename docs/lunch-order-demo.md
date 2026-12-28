# Demo: an AI agent takes the team's lunch order

A user asks an AI agent with a shell, such as Claude Code, to sort out lunch from a restaurant. The agent asks for the menu with a request link, builds the order form from it, and writes out the order. Every file and answer moves through Fidant. The agent finds the commands in https://fidant.se/llms.txt and the form's format in https://fidant.se/request-template.txt.

## The steps

1. The agent starts a request in the background, reads the link from the first line of `request.txt` and gives it to the user. The link holds no secret. It works for 10 minutes unless the command gets `--wait <minutes>`.

   ```sh
   mkdir -p inbox
   fidant request inbox > request.txt 2> fidant-request.log < /dev/null &
   ```

2. The user opens the link, picks the menu (a PDF or a photo) and presses Submit. The CLI saves it in `inbox`, prints its path once the checksum matched, and exits.
3. The agent reads the menu and writes the order form as a template link: `https://fidant.se/request#t=` and then this JSON, percent-encoded. Each section of the menu is a choice field.

   ```json
   {"v":1,"group":true,"fields":[
     {"kind":"choice","label":"Starters","multi":true,"options":["Tomato soup with basil, 65 kr","Toast Skagen, 95 kr","No starter"]},
     {"kind":"choice","label":"Mains","multi":true,"options":["Fish soup with aioli, 145 kr","Chicken curry, rice, 129 kr","Falafel bowl (vegan), 119 kr","Råraka med löjrom, 165 kr","No main"]},
     {"kind":"choice","label":"Drinks","multi":true,"options":["Lingonberry juice, 25 kr","Sparkling water, 20 kr","Coffee, 25 kr","No drink"]}
   ]}
   ```

4. The user opens the template link, checks the fields, presses Continue, Add link and Continue again, and shares the group link with the team. The page must stay open until the answers are printed in step 6: they are kept only in that tab.
5. Each colleague opens the group link, picks dishes, fills in their name and presses Submit.
6. The user presses Stop collecting, confirms, and prints the page to a PDF. The agent makes a second request link as in step 1, and the user sends the PDF to it.
7. The agent reads the answers and writes the order:

   ```text
   1 Tomato soup with basil   65 kr  (Ben)
   1 Fish soup with aioli    145 kr  (Anna)
   1 Falafel bowl (vegan)    119 kr  (Ben)
   1 Råraka med löjrom       165 kr  (Chris)
   1 Lingonberry juice        25 kr  (Ben)
   2 Coffee                   50 kr  (Anna, Ben)

   Total                     569 kr
   ```

## Who can read what

As long as fidant.se serves the published code (see [how Fidant works](how-fidant-works.md)), only the agent's CLI can decrypt the menu, and only the user's open page can decrypt the colleagues' answers. The template link holds no key, but anyone who reads it can read the dishes in it. Once the agent reads a saved file, its content goes to the agent's model provider. `llms.txt` tells agents to leave saved files alone unless the user asks, and here the user does. Anyone with the group link can order, and nobody checks the names.

## The run

Run on 2026-12-10 against fidant.se with the released CLI 0.18.0 and Claude Code as the agent. The restaurant is made up. A script in headless Chromium played the user and the three colleagues, all on the same computer as the agent, so this run says nothing about other browsers or about networks that need the relay. Both files arrived with matching checksums, and the order matched what the script picked.

What got in the way:

- `fidant request` couldn't label its file field "Menu", so the user saw "File". Since CLI 0.23.0, `--file Menu` labels it (FID-759). It couldn't ask for choices either, so the order form needed the user's page; the release after 0.28.0 adds `--choice` and `--text` (FID-834).
- The page has no way to copy or download a group's answers, hence the PDF in step 6 (FID-824).
- Every field needs an answer, hence "No starter" and the like (FID-825).
- The example in `request-template.txt` added a "Your name" field, but the submit page already asks for a name, so the form above leaves it out. The example no longer has it (FID-826).
