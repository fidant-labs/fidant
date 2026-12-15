// The pieces of the send page's step 1, what to send. The page (SendPage.tsx) keeps their state and
// decides what each change does.

import type { FileSource } from "@fidant/transfer/send-file";
import { MAX_TEXT_LENGTH } from "@fidant/transfer/text-secret";
import { Icon } from "#components/icons";
import { Button } from "#components/ui/button";
import { Label } from "#components/ui/label";
import { FileRow } from "../../components/FileRow.tsx";
import { FormField, SecretBox } from "../../components/form.tsx";
import { FieldError, Hint } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { formatBytes } from "../../lib/format.ts";
import type { HandedFile } from "../../lib/local-file.ts";

/** The added files, in the order they go, each with Remove until the first link. */
export function AddedFiles({
  files,
  locked,
  onRemove,
}: {
  files: readonly FileSource[];
  locked: boolean;
  onRemove(index: number): void;
}) {
  const { t } = useI18n();
  return (
    <ul id="files" class="my-8 flex list-none flex-col gap-3 p-0">
      {files.map((added, index) => (
        <li
          // Keyed by place: the same file may be added twice.
          key={index}
          class="flex items-center gap-3 rounded-2xl border-2 border-solid border-border bg-card px-4 py-4"
        >
          <FileRow file={added} />
          {!locked && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t.send.removeFor(added.name)}
              // Focus moves to the next Remove button, so a held Enter would remove it too.
              onKeyDown={(event) => {
                if (event.repeat) {
                  event.preventDefault();
                }
              }}
              onClick={() => onRemove(index)}
            >
              <Icon name="x" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The box for a secret, with Remove until the first link. */
export function SecretField({
  defaultValue,
  length,
  tooLong,
  locked,
  onInput,
  onRemove,
}: {
  /** The text as the box mounts: it is not a controlled field. */
  defaultValue: string | undefined;
  /** How long the typed text is. */
  length: number;
  tooLong: boolean;
  locked: boolean;
  onInput(value: string): void;
  onRemove(): void;
}) {
  const { t } = useI18n();
  return (
    <FormField class="relative my-8">
      <Label htmlFor="text">{t.secret.label}</Label>
      <SecretBox
        id="text"
        defaultValue={defaultValue}
        disabled={locked}
        onInput={(event) => onInput(event.currentTarget.value)}
        aria-invalid={tooLong ? "true" : "false"}
        aria-describedby={tooLong ? "text-error text-hint" : "text-hint"}
      />
      <Hint id="text-hint" class="m-0">
        {t.secret.hint(MAX_TEXT_LENGTH)}
      </Hint>
      {/* Always rendered so the status is announced; the count stays outside it so each key isn't read out. */}
      <FieldError id="text-error" when={tooLong} otherwise="-mt-2 mb-0">
        {tooLong && `${t.secret.count(length, MAX_TEXT_LENGTH)} `}
        <span role="status">{tooLong && t.secret.tooLong}</span>
      </FieldError>
      {/* At the field's upper right, level with the label, as on the cards, but last in the markup,
          where it used to sit, so the keyboard reaches it after the box. */}
      {!locked && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute -top-2.5 right-0"
          aria-label={t.send.removeSecret}
          onClick={onRemove}
        >
          <Icon name="x" />
        </Button>
      )}
    </FormField>
  );
}

/**
 * Asks whether to take the file the CLI handed over. Above the pickers, where a taken file is then
 * listed. The status region is rendered empty before the question, so it is announced when it
 * appears, and holds no control. Whoever handed the file over chose its name: it comes after the
 * warning, in a block of its own that clips what it paints outside its lines.
 */
export function HandedQuestion({
  asked,
  onTake,
  onOther,
}: {
  /** The file the page asks about, if any. */
  asked: HandedFile | undefined;
  onTake(handed: HandedFile): void;
  onOther(): void;
}) {
  const { t, lang } = useI18n();
  return (
    <section
      aria-labelledby={asked && "handed-title"}
      class={asked && "my-8 rounded-2xl border-2 border-solid border-border bg-card px-4 py-4"}
    >
      <div role="status">
        {asked && (
          <>
            <h2 id="handed-title" tabIndex={-1} class="m-0 text-[1.25rem] font-bold outline-none">
              {t.send.handed.title}
            </h2>
            <p class="mt-2 mb-0">{t.send.handed.body}</p>
            <div class="mt-4 flex items-center gap-3">
              <Icon name="file" class="size-8 flex-none text-muted-foreground" />
              <div class="min-w-0 flex-1">
                <div class="overflow-hidden font-semibold wrap-anywhere">{asked.name}</div>
                <div class="text-muted-foreground">{formatBytes(asked.size, lang)}</div>
              </div>
            </div>
          </>
        )}
      </div>
      {asked && (
        <div class="mt-4 flex flex-wrap gap-3">
          <Button type="button" onClick={() => onTake(asked)}>
            {t.send.handed.take}
          </Button>
          <Button type="button" variant="outline" onClick={onOther}>
            {t.send.handed.other}
          </Button>
        </div>
      )}
    </section>
  );
}
