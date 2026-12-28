// What the receive page shows of an item that has arrived: a text with Copy, and a file's download
// link, which a group request's submissions use too.

import { decodeText } from "@fidant/transfer/text-secret";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "#components/icons";
import { Button, buttonVariants } from "#components/ui/button";
import { SwapLabel, useCopyNote } from "../../components/copy.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { cn } from "../../lib/cn.ts";

/** A received text, as plain text outside any form field so session restore has none of it to save, with a button that copies it. */
export function ShownText({
  blob,
  label,
  labelId,
  onUnreadable,
}: {
  blob: Blob;
  /** The box's name, the secret's by default. */
  label?: string;
  /** The id of the heading that shows `label`, which tells one Copy from another. */
  labelId?: string;
  /** The browser couldn't read the text; without it, the error shows in the text's place. */
  onUnreadable?: () => void;
}) {
  const { t } = useI18n();
  const [text, setText] = useState<string | undefined>(undefined);
  const [unreadable, setUnreadable] = useState(false);
  const { note, copy } = useCopyNote();

  useEffect(() => {
    void decodeText(blob).then(setText, onUnreadable ?? (() => setUnreadable(true)));
  }, [blob]);

  return (
    <div class="my-4 flex flex-col gap-3">
      <section
        class="max-h-[66dvh] overflow-y-auto rounded-lg border border-input px-2.5 py-2 text-base transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm dark:bg-input/30"
        aria-label={label ?? t.secret.textLabel}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the box scrolls, so keyboard users must reach it.
        tabIndex={0}
        translate={unreadable}
        // Select-all would take the whole page, which is not a form field: keep it to the text.
        // The phone menu's Select All still takes the page: only user-select: all would stop
        // it, and that removes partial selection, while the Copy button already copies it all.
        onKeyDown={(e) => {
          // Shift or Alt with A is another shortcut, such as tab search; toLowerCase keeps Caps Lock working.
          const ctrlOrCmdOnly = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;
          // A Cyrillic or Greek layout gives another key for the A key, which browsers still take
          // as select-all. A Latin letter there is its own shortcut, such as Ctrl+Q on AZERTY.
          const isA = e.key.toLowerCase() === "a" || (e.code === "KeyA" && !/^[a-z]$/i.test(e.key));
          if (ctrlOrCmdOnly && isA) {
            e.preventDefault();
            getSelection()?.selectAllChildren(e.currentTarget);
          }
        }}
      >
        {unreadable ? (
          <div role="alert" class="flex items-start gap-2">
            <Icon name="alert" class="mt-0.5 size-5 flex-none text-destructive" />
            <div>
              <p class="m-0 font-medium">
                {label && <span class="sr-only">{label}: </span>}
                {t.secret.problems.save.title}
              </p>
              <p class="m-0 text-muted-foreground">{t.secret.problems.save.body}</p>
            </div>
          </div>
        ) : (
          <pre class="whitespace-pre-wrap wrap-anywhere">{text}</pre>
        )}
      </section>
      <div class="flex flex-wrap items-center gap-3" hidden={unreadable}>
        <Button
          onClick={() => text !== undefined && copy(text)}
          disabled={text === undefined}
          aria-describedby={labelId}
        >
          <SwapLabel
            idle={t.secret.copy}
            active={t.secret.copyNote.copied}
            on={note === "copied"}
          />
        </Button>
        <span
          class={`text-[0.85rem] text-muted-foreground ${note === "copied" ? "sr-only" : ""}`}
          role="status"
        >
          {note && label && <span class="sr-only">{label}: </span>}
          {note && t.secret.copyNote[note]}
        </span>
      </div>
    </div>
  );
}

/** Starts the download once by itself unless `auto` is false, and stays as a button in case the browser blocked that. */
export function SaveLink({
  blob,
  name,
  label,
  auto = true,
  saved = false,
  onSave,
}: {
  blob: Blob;
  name: string;
  label: string;
  auto?: boolean;
  /** The button was pressed before: it says Downloaded, and still downloads. */
  saved?: boolean | undefined;
  /** The button was pressed. */
  onSave?: () => void;
}) {
  const { t } = useI18n();
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  const anchor = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (auto) {
      anchor.current?.click();
    }
  }, [url]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    // cn drops the base `border-transparent`, which would otherwise hide the outline's border.
    <a
      ref={anchor}
      class={cn(buttonVariants({ variant: "outline" }))}
      href={url}
      download={name}
      onClick={onSave}
    >
      {auto ? label : <SwapLabel idle={label} active={t.receive.downloaded} on={saved} />}
    </a>
  );
}
