// The optional "Your name" field of whoever sends, on the send and submit pages. The Request a file
// page has its own (pages/request/RequestPage.tsx says why).

import { MAX_FROM_LENGTH } from "@fidant/transfer/frames";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import { FormField } from "./form.tsx";
import { FieldError, Hint } from "./text.tsx";

export function NameField({
  id,
  class: className,
  value,
  error,
  hint,
  locked,
  onInput,
}: {
  /** The input's; the hint and the error get it with `-hint` and `-error` after it. */
  id: string;
  /** The space above the field. */
  class: string;
  value: string;
  /** What is wrong with the name, "" while nothing is. */
  error: string;
  hint: string;
  locked: boolean;
  onInput(value: string): void;
}) {
  const { t } = useI18n();
  return (
    <FormField class={`${className}`}>
      <Label htmlFor={id}>
        {t.send.fromLabel} <span class="font-normal text-muted-foreground">{t.send.optional}</span>
      </Label>
      <Input
        id={id}
        type="text"
        autoComplete="name"
        maxLength={MAX_FROM_LENGTH}
        value={value}
        onInput={(event) => onInput(event.currentTarget.value)}
        disabled={locked}
        aria-invalid={error ? "true" : "false"}
        aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`}
      />
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
      <Hint id={`${id}-hint`} class="m-0">
        {hint}
      </Hint>
    </FormField>
  );
}
