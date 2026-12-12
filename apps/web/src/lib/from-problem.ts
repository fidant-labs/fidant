// The check of a sender's name, as the send and submit pages make it before the name goes.

import { hasForbiddenCharacters, metaFits } from "@fidant/transfer/frames";

type Item = { name: string; type: string; size: number };

/** Why the name can't go with these items, or "": it holds characters the frames refuse, or makes an item's metadata too long. */
export function fromProblem(
  name: string,
  items: ReadonlyArray<Item | null | undefined>,
): "unsafe" | "tooLong" | "" {
  if (hasForbiddenCharacters(name)) {
    return "unsafe";
  }
  return items.some((item) => item && !metaFits(item, name)) ? "tooLong" : "";
}
