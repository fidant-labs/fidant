# 0253: Say a link was opened in a channel only after a post

- Status: Proposed
- Date: 2026-12-28
- Linear: FID-1062
- Features: chat

This record amends 0032 (`0032-slack-and-mattermost-commands.md`), which stays Accepted, in what a channel's card and the safety number say once the link is opened.

## Context

- A card made for a channel offers to post its link there and to copy it. The sender can copy the link and send it some other way, before a post, after a refused one or without one.
- Once such a link was opened, its card said "Opened in #<channel>", and the safety number said "Ask whoever opened it in #<channel> to read the number on their screen". The page knew that it hadn't posted the link. The sender could look for the person in the wrong place, at the step that settles who it is.

## Options considered

- **Use the words of a person's card, with the card's name in place of the person's.** "Ask #general to read the number" names nobody.
- **Ask "whoever opened it" without a place.** The sender can't reach whoever that is, and "it" can read as the number.
- **Say that the link wasn't posted in the channel.** A post that got no answer within 15 seconds counts as failed, but the chat may have taken it.
- **Leave the place out unless the chat took the post (chosen).**

## Decision

The page says that a link was opened in the channel only when the chat answered that it took the page's post of that link. Otherwise the card says "The link for #<channel> has been opened", and the safety number says "Ask the person the link is for to read the number on their screen". When the recipient's page runs an older version of Fidant, the card says "Ask whoever opened the link to reload that page". That holds with no post, a refused one, one that got no answer, and one still on its way. The words then claim nothing about where the link was opened. After a post, both sentences say "whoever opened the link in #<channel>".

### What it amends

- 0032, "its status reads "Not posted yet", "Waiting for someone in #<channel> to open it" once it is posted, and "Opened in #<channel>" once it is opened, and the safety number asks the sender to have whoever opened it in the channel read theirs": the last two only for a link the chat took a post of, and in the words above (0253).

## Consequences

- A posted link that the sender also copies and sends elsewhere still reads "Opened in #<channel>". The page can't tell which copy was opened.
- Nothing new is sent to our server or the chat.
- Checks: `apps/e2e/tests/slack-post.spec.ts`, "a card and its number say a link was opened in #general only if it was posted there", in English and Swedish.
