// Which section of a docs page the reader is in, apart from DocsLayout so it can be tested.

/**
 * The id of the section the reader is in. `reached` holds the ids of the sections that have any
 * part above the line near the top of the viewport (the observers' region reaches from far above
 * the page down to that line), so the current one is the last of them in page order. Once the
 * reader has scrolled past the top of the content and the page's end is in view, the last section
 * is current, since a short last section may never reach the line; a page that fits the screen
 * never gets there. Undefined while no section has reached the line.
 */
export function currentSection(
  ids: readonly string[],
  reached: ReadonlySet<string>,
  atEnd: boolean,
  scrolled: boolean,
): string | undefined {
  if (atEnd && scrolled) {
    return ids.at(-1);
  }
  return ids.findLast((id) => reached.has(id));
}
