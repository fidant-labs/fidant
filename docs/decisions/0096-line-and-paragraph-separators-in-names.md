# 0096: Line and paragraph separators in recipients' names

- Status: Accepted
- Date: 2026-12-05
- Linear: FID-647
- Features: cli

This record amends two records where they keep a recipient's name free of line breaks by refusing or dropping characters of Unicode category `Cc` or `Cf` only: 0070 (`0070-several-recipients-without-the-menu.md`), which checks `--to` names with `--print-links`, and 0080 (`0080-add-a-recipient-without-the-menu.md`), whose `Name:` line drops such characters as they are typed. Read them with the replacements under "What it amends" below. It doesn't amend 0001 (`0001-e2e-tests-and-leak-model.md`), 0041's class K or the invariants in `AGENTS.md`: a name still never leaves the command.

## Context

- With `--print-links`, each named link is printed as a `name<TAB>link` line (0070). Category `Cc` holds the tab, `\n` and `\r`, so a name can't hold them.
- U+2028 LINE SEPARATOR and U+2029 PARAGRAPH SEPARATOR are in categories `Zl` and `Zp`, so a name could hold them. Readers that split on `\n` only (shell `read`, `awk`, `cut`, Node's `readline`) still see one line per link. Readers that also take U+2028 and U+2029 as line ends, such as Python's `str.splitlines()`, see two, and a script could then pair a link, which carries its key, with the wrong name. Only the sender gives the names, so nobody else can cause this.
- The refusal says a name "can't hold a tab, a line break or another control character", which these two characters contradict.
- The command had three copies of the `Cc`/`Cf` rule: the `--to` check (`link-output.ts`), the menu's and the `Name:` line's typed characters (`typedChar` in `menu-state.ts`) and `printable()` (`printable.ts`), which replaces such characters with `?` in outside text before it reaches the terminal.

## Options considered

- **Widen only the `--to` check.** It closes the `--print-links` case, but a name typed on the `Name:` line is printed the same way and would still take U+2028, and the rule would stay in three copies.
- **Widen the one shared rule (chosen).** `printable.ts` holds the rule, `Cc`, `Cf`, `Zl` and `Zp`, and the `--to` check, the typed characters and `printable()` all use it. A file name or error message with U+2028 then shows `?` too, which no terminal needs but which costs nothing.

## Decision

The command keeps one rule for characters it won't take into a name or write as given: Unicode categories `Cc`, `Cf`, `Zl` and `Zp` (`apps/cli/src/printable.ts`). A `--to` name holding one is refused with exit 2, a typed one is dropped, and `printable()` replaces it with `?`. The refusal's words stay: U+2028 and U+2029 are line breaks.

### What it amends

- 0070, under Decision, the bullet on checking names with `--print-links`, the words "a name with a character of Unicode category `Cc` or `Cf` (the menu's own rule for typed names)": "a name with a character of Unicode category `Cc`, `Cf`, `Zl` or `Zp` (the menu's own rule for typed names, 0096)".
- 0080, under "The `Name:` line", the words "Characters of Unicode category `Cc` or `Cf`, Tab and escape sequences such as arrow keys included, are dropped as typed": "Characters of Unicode category `Cc`, `Cf`, `Zl` or `Zp` (0096), Tab and escape sequences such as arrow keys included, are dropped as typed".

## Consequences

- `docs/how-fidant-works.md` names `Zl` and `Zp` beside `Cc` and `Cf` for `--to` names and the `Name:` line.
- A new place that takes or prints a name uses `hasUnprintable()` or `printable()` from `printable.ts`, not a copy of the rule.
- No form a released command uses changes, so the command's version and floor stay.
