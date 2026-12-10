// The pieces of the send page's step 1, what to send. The page (SendPage.tsx) keeps their state and
// decides what each change does.

import { MAX_FROM_LENGTH } from "@fidant/transfer/frames";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import type { Messages } from "../i18n/site-en.ts";
import { field, fieldError, hint } from "../ui.tsx";

/** The sender's name. It locks with the item once a link exists, so it belongs to this step. */
export function NameField({
  value,
  error,
  locked,
  mail,
  onInput,
}: {
  value: string;
  error: keyof Messages["send"]["fromError"] | "";
  locked: boolean;
  /** The server sends mail, so the hint says where the name goes then. */
  mail: boolean;
  onInput(value: string): void;
}) {
  const { t } = useI18n();
  return (
    <div class={`mt-8 ${field}`}>
      <Label htmlFor="from">
        {t.send.fromLabel} <span class="font-normal text-muted-foreground">{t.send.optional}</span>
      </Label>
      <Input
        id="from"
        type="text"
        autoComplete="name"
        maxLength={MAX_FROM_LENGTH}
        value={value}
        onInput={(event) => onInput(event.currentTarget.value)}
        disabled={locked}
        aria-invalid={error ? "true" : "false"}
        aria-describedby={error ? "from-error from-hint" : "from-hint"}
      />
      {error && (
        <p id="from-error" class={fieldError}>
          {t.send.fromError[error]}
        </p>
      )}
      <p id="from-hint" class={`m-0 ${hint}`}>
        {t.send.fromHint}
        {mail && ` ${t.send.fromHintEmail}`}
      </p>
    </div>
  );
}
