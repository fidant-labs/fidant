# 0168: The send page in two steps

- Status: Accepted
- Date: 2026-12-23
- Linear: FID-639
- Features: send, chat

This record amends 0032 (`0032-slack-and-mattermost-commands.md`): read the sentence of it that "Replacements" below lists with that replacement, from FID-639's merge. Layout only: nothing changes in how a file is sent, in what the server sees or in what counts as a leak.

## Context

The send page had three steps: what to send, add recipients, share the links. FID-413 kept step 3 below the fold until the sender pressed a second Continue or scrolled to it, so a new link didn't pull a sender past the form who had more people to add.

Most sends go to one person. They added that person, saw nothing happen, and had to press Continue to reach Copy link.

A link's card also had a fixed least height, so the cards below it never move (FID-292). It was sized for the tallest state a link passes through, so a waiting card, the state it is in most, had empty space.

## Options considered

Where a new link shows:

| Option                                                                                 | For                                                                       | Against                                                                       |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A. Keep three steps, and glide to step 3 after Add, with "Add another" on the way back | The steps stay apart                                                      | Two jumps for each further recipient                                          |
| B. The cards sit under the form in step 2, and there is no step 3 (chosen)             | One step fewer. The link and the form for the next recipient are together | With many recipients, a new card at the end of the list can be below the fold |

Where focus goes after Add: to Copy link, which is one key less for one recipient, or stays in the name field (chosen), which is where the next name goes.

How a card keeps one height:

| Option                                                                        | For                                                      | Against                                                                                                                      |
| ----------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| A. A least height for each kind of card, measured by hand                     | No markup                                                | Holds only for the names, languages and widths it was measured with: a longer name wraps the waiting line and the card jumps |
| B. The waiting state's own line and buttons hold their space, hidden (chosen) | Right for every name, language and width, with no number | Hidden buttons stay in the page                                                                                              |

## Decision

1. **Two steps.** Step 1 is what to send, step 2 is the recipients and their links. The cards are under the form. Enter in "Your name" does what Continue does, and nothing while Continue is off.
2. **After Add**, focus stays in the name field, and a screen reader hears that the link waits, or, for one made for a channel, that it isn't posted yet. If the first card isn't whole on screen, the page scrolls just far enough to show it. A later card doesn't scroll the page, because a longer list would take the name field off the screen.
3. **One height.** A card is as tall as while its link waits, in every state on the way to delivered. What shows only while the link waits and what shows only while it moves take turns in one row at the bottom: the buttons that share the link, or the connection and the progress. On a phone the percentage is beside the step's name instead. The connection shows from the moment it is known, during the safety number's check too, with "Compare number" beside it when the sender has put the check off. On a phone narrower than 360 px its link says only "More". Texts that show on the way to delivered are no longer than the waiting line, so during the check the status line says that the link has been opened, then "Waiting for them to confirm too".

   Three things may still make a card taller:
   - A long error.
   - The relay's ask (0036). It needs the sender, it isn't on the normal way to delivered, and room for it would be empty space on every waiting card.
   - An emailed link's own lines: the link, which shows only once it may be passed on, and the mail's status. Mail is off, so this is accepted for now and settled before mail is turned on (FID-963).
4. **Slack.** "Posted in #<channel> at <time>" takes the post button's place, and shows while the link can be opened.
5. **Focus.** When a link is opened while one of its share buttons, or the note after a post, has focus, the card's status line takes it.

The Request a file page keeps its three steps (0112).

### Replacements

| Record | Where it says                                                                       | Read                                                                           |
| ------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 0032   | "The page opened from a chat": "and step 3 says to post each link there or copy it" | There is no step 3. Each link's card, in step 2, has the post and copy buttons |

## Consequences

- The text that told the sender to pass each link on and to keep the page open is gone with step 3. The bottom bar still says "Keep the tab open", and closing the tab asks first.
- The menu's live dot beside Send shows from the first link, not once the sender has reached step 3.
- A new state that a link passes through on the way to delivered fits in the waiting state's height, or the cards jump. `apps/e2e/tests/delivery.spec.ts` checks a safety-number card on phones 320, 360 and 390 px wide, in English.
