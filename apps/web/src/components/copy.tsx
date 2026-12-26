// Copying a text: the hook that copies it, and the label that shows it was copied.

import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./icons.tsx";

/** Shows `active` in place of `idle` without the width changing: both share one grid cell and the hidden one keeps its space. */
export function SwapLabel({
  idle,
  active,
  on,
}: {
  idle: ComponentChildren;
  active: ComponentChildren;
  on: boolean;
}) {
  return (
    <span class="grid justify-items-center">
      <span class={`col-start-1 row-start-1 ${on ? "invisible" : ""}`}>{idle}</span>
      <span
        class={`col-start-1 row-start-1 inline-flex items-center gap-1.5 ${on ? "" : "invisible"}`}
      >
        <Icon name="check" class="size-4" />
        {active}
      </span>
    </span>
  );
}

type CopyNote = "copied" | "failed";

/** Hides the note of the copy that the clipboard holds. */
let hideLast = () => {};

/** Copies a text to the clipboard; `note` says how it went, as a `copyNote` key, for 4 s. */
export function useCopyNote() {
  const [note, setNote] = useState<CopyNote | "">("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const hide = useRef(() => setNote("")).current;
  const gone = useRef(false);

  useEffect(
    () => () => {
      gone.current = true;
      clearTimeout(timer.current);
      if (hideLast === hide) {
        hideLast = () => {};
      }
    },
    [hide],
  );

  const showNote = (next: CopyNote) => {
    if (gone.current) {
      return;
    }
    clearTimeout(timer.current);
    if (next === "copied") {
      hideLast();
      hideLast = hide;
    }
    setNote(next);
    timer.current = setTimeout(hide, 4000);
  };

  const copy = async (text: string) => {
    try {
      if (!navigator.clipboard) {
        throw new Error("no clipboard");
      }
      await navigator.clipboard.writeText(text);
      showNote("copied");
    } catch {
      showNote("failed");
    }
  };

  return { note, copy };
}
