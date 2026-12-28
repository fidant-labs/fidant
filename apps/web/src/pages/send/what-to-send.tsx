// The pieces of the send page's step 1, what to send. The page (SendPage.tsx) keeps their state and
// decides what each change does.

import type { FileSource } from "@fidant/transfer/send-file";
import { MAX_TEXT_LENGTH } from "@fidant/transfer/text-secret";
import { useRef } from "preact/hooks";
import { Icon } from "#components/icons";
import { Button, dropRepeat } from "#components/ui/button";
import { Card, CardContent } from "#components/ui/card";
import { useArmed } from "../../components/CheckNumber.tsx";
import { FormField, SecretBox } from "../../components/form.tsx";
import { ItemCard } from "../../components/ItemCard.tsx";
import { RemoveButton } from "../../components/RemoveButton.tsx";
import { StepActions } from "../../components/step.tsx";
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
  const { t, lang } = useI18n();
  return (
    <ul id="files" class="my-8 flex list-none flex-col gap-3 p-0">
      {files.map((added, index) => (
        // Keyed by place: the same file may be added twice.
        <li key={index}>
          <ItemCard
            icon={<Icon name="file" class="size-5 flex-none text-muted-foreground" />}
            title={added.name}
            actions={
              !locked && (
                <RemoveButton
                  aria-label={t.send.removeFor(added.name)}
                  // Focus moves to the next Remove button, so a held Enter would remove it too.
                  onKeyDown={dropRepeat}
                  onClick={() => onRemove(index)}
                />
              )
            }
          >
            <span class="text-muted-foreground">{formatBytes(added.size, lang)}</span>
          </ItemCard>
        </li>
      ))}
    </ul>
  );
}

/** A secret's box. `key` stays with it when one before it goes, so its height and focus do too. */
export type Box = { key: number; text: string };

/** The box of the secret at `index`. */
export const secretId = (index: number) => (index === 0 ? "text" : `text-${index + 1}`);

/** A box for each secret, numbered when there are several, with Remove until the first link. */
export function SecretFields({
  secrets,
  locked,
  onInput,
  onRemove,
}: {
  secrets: readonly Box[];
  locked: boolean;
  onInput(index: number, value: string): void;
  onRemove(index: number): void;
}) {
  const { t } = useI18n();
  return (
    <ul id="secrets" class="my-8 flex list-none flex-col gap-3 p-0">
      {secrets.map(({ key, text }, index) => {
        const id = secretId(index);
        const tooLong = text.length > MAX_TEXT_LENGTH;
        const name = secrets.length > 1 ? t.secret.numbered(index + 1) : undefined;
        return (
          <li key={key}>
            <ItemCard
              icon={<Icon name="key" class="size-5 flex-none text-muted-foreground" />}
              title={<label for={id}>{name ?? t.secret.label}</label>}
              actions={
                !locked && (
                  <RemoveButton
                    aria-label={name ? t.send.removeFor(name) : t.send.removeSecret}
                    onKeyDown={dropRepeat}
                    onClick={() => onRemove(index)}
                  />
                )
              }
            >
              <FormField class="mt-3">
                <SecretBox
                  id={id}
                  value={text}
                  disabled={locked}
                  onInput={(event) => onInput(index, event.currentTarget.value)}
                  aria-invalid={tooLong ? "true" : "false"}
                  aria-describedby={tooLong ? `${id}-error ${id}-hint` : `${id}-hint`}
                />
                <Hint id={`${id}-hint`} class="m-0">
                  {t.secret.hint(MAX_TEXT_LENGTH)}
                </Hint>
                {/* Always rendered so the status is announced; the count stays outside it so each key isn't read out. */}
                <FieldError id={`${id}-error`} when={tooLong} otherwise="-mt-2 mb-0">
                  {tooLong && `${t.secret.count(text.length, MAX_TEXT_LENGTH)} `}
                  <span role="status">{tooLong && t.secret.tooLong}</span>
                </FieldError>
              </FormField>
            </ItemCard>
          </li>
        );
      })}
    </ul>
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
  onTake(handed: HandedFile, event: MouseEvent): void;
  onOther(): void;
}) {
  const { t, lang } = useI18n();
  // Another address in this tab can swap the question, so only the page's first one is quick (0249).
  const first = useRef(asked);
  first.current ??= asked;
  const armed = useArmed(asked);
  return (
    <section aria-labelledby={asked && "handed-title"}>
      {/* Without a question no card shows, but the status region stays in the page. */}
      <Card size="lg" className={asked ? "my-8" : "contents"}>
        <CardContent>
          <div role="status">
            {asked && (
              <>
                <h2
                  id="handed-title"
                  tabIndex={-1}
                  class="m-0 text-[1.25rem] font-bold outline-none"
                >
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
            <StepActions stack>
              <Button
                disabled={asked !== first.current && !armed}
                onClick={(event) => onTake(asked, event)}
              >
                {t.send.handed.take}
              </Button>
              <Button variant="outline" onClick={onOther}>
                {t.send.handed.other}
              </Button>
            </StepActions>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
