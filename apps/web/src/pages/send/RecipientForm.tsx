// The form of the send page's step 2, which adds a recipient, and the connection options under it.
// The page (SendPage.tsx) keeps their state, checks what is typed, adds the link and sets the relay.

import { MAX_ADDRESS } from "@fidant/protocol";
import { Alert, AlertDescription } from "#components/ui/alert";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { FormField, FormRows } from "../../components/form.tsx";
import { Link } from "../../components/Link.tsx";
import { type LinkKind, LinkKindToggle } from "../../components/LinkKindToggle.tsx";
import { FieldError, Hint } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { Messages } from "../../i18n/site-en.ts";

/** What the recipient form holds between renders, apart from the typed name and address. */
export type RecipientFields = {
  linkKind: LinkKind;
  /** Emailing a link is opt-in: until the sender ticks it, there is no email field. */
  useEmail: boolean;
  nameError: keyof Messages["send"]["nameError"] | "";
  emailError: boolean;
};

/** The form to add a recipient, or a link for the channel, and the hints it is described by. */
export function RecipientForm({
  fields,
  onChange,
  onSubmit,
  forChat,
  mail,
  text,
  off,
  problem,
}: {
  fields: RecipientFields;
  onChange(patch: Partial<RecipientFields>): void;
  /** The page reads the inputs named "name" and "email" from the submitted form. */
  onSubmit(event: Event): void;
  /** The channel the link goes to, which takes no name and no address. */
  forChat: string | undefined;
  /** The server sends mail, so the form offers the email choice. */
  mail: boolean;
  /** A secret goes alone, so the wording is a secret's. */
  text: boolean;
  /** Nobody can be added: there is nothing to send, or the list is full. */
  off: boolean;
  /** Why nobody can be added, if the form says so. */
  problem: string | undefined;
}) {
  const { t } = useI18n();
  return (
    <>
      <FormRows
        onSubmit={onSubmit}
        // A held Enter that started on the last Remove button lands here and would submit an empty name.
        onKeyDown={(event) => {
          if (event.repeat && event.key === "Enter") {
            event.preventDefault();
          }
        }}
        noValidate
      >
        <LinkKindToggle
          name="kind"
          value={fields.linkKind}
          hintId="check-hint"
          disabled={off}
          class="basis-full"
          onChange={(linkKind) => onChange({ linkKind })}
        />
        {!forChat && (
          <FormField class="basis-full">
            <Label htmlFor="recipient-name">{t.send.recipientLabel}</Label>
            <Input
              id="recipient-name"
              name="name"
              type="text"
              placeholder={t.send.recipientPlaceholder}
              autoComplete="off"
              maxLength={100}
              disabled={off}
              // Only while an error shows: a new object would draw every card again on each key.
              onInput={() => fields.nameError && onChange({ nameError: "" })}
              aria-invalid={fields.nameError ? "true" : "false"}
              aria-describedby={
                [fields.nameError && "name-error", problem && "recipient-hint"]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
            />
            {fields.nameError && (
              <FieldError id="name-error">{t.send.nameError[fields.nameError]}</FieldError>
            )}
          </FormField>
        )}
        {mail && !forChat && (
          <FormField class="basis-full">
            {/* Off by default: the safe way is to pass the link on yourself. */}
            <Label className="items-start leading-snug font-normal">
              <input
                type="checkbox"
                class="mt-0.5 size-4 flex-none accent-primary"
                checked={fields.useEmail}
                disabled={off}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  onChange({
                    useEmail: checked,
                    emailError: false,
                    // An emailed link passes our mail service, so it starts with the safety number.
                    ...(checked && { linkKind: "check" }),
                  });
                }}
              />
              {t.send.emailChoice}
            </Label>
            {fields.useEmail && (
              <>
                <Alert role="note" id="email-notice">
                  <AlertDescription>
                    {text ? t.secret.emailNotice : t.send.emailNotice}{" "}
                    <Link href="/how/link" class="font-medium underline underline-offset-4">
                      {t.send.emailMore}
                    </Link>
                  </AlertDescription>
                </Alert>
                <Label htmlFor="recipient-email">{t.send.emailLabel}</Label>
                <Input
                  id="recipient-email"
                  name="email"
                  type="email"
                  required
                  autoComplete="off"
                  maxLength={MAX_ADDRESS}
                  disabled={off}
                  onInput={() => fields.emailError && onChange({ emailError: false })}
                  aria-invalid={fields.emailError ? "true" : "false"}
                  aria-describedby={fields.emailError ? "email-error email-notice" : "email-notice"}
                />
                {fields.emailError && <FieldError id="email-error">{t.send.emailError}</FieldError>}
              </>
            )}
          </FormField>
        )}
        <div class="flex basis-full flex-wrap gap-2">
          <Button
            type="submit"
            id="add"
            disabled={off}
            aria-describedby={forChat && problem ? "recipient-hint" : undefined}
          >
            {forChat
              ? t.send.chat.create(forChat)
              : mail && fields.useEmail
                ? fields.linkKind === "check"
                  ? t.send.addEmailCheck
                  : t.send.addEmail
                : fields.linkKind === "check"
                  ? t.send.addCheck
                  : t.send.add}
          </Button>
        </div>
      </FormRows>
      {!off && fields.linkKind === "check" && (
        <Hint id="check-hint" class="mb-0">
          {t.send.check.hint(text ? "secret" : "file")}
        </Hint>
      )}
      {problem && <Hint id="recipient-hint">{problem}</Hint>}
    </>
  );
}

/** Whether the send may go through our relay, under a line that opens it. */
export function ConnectionOptions({
  allowRelay,
  onChange,
  text,
}: {
  allowRelay: boolean;
  onChange(allow: boolean): void;
  /** A secret goes alone, so the wording is a secret's. */
  text: boolean;
}) {
  const { t } = useI18n();
  return (
    <details class="mt-6 text-[0.9rem]">
      <summary class="cursor-pointer text-muted-foreground">{t.send.connectionOptions}</summary>
      <div class="mt-4 flex items-start gap-2.5">
        <input
          type="checkbox"
          id="allow-relay"
          class="mt-0.5 size-4 flex-none accent-primary"
          checked={allowRelay}
          aria-describedby="allow-relay-description"
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        <div class="flex flex-col gap-1">
          <Label htmlFor="allow-relay" className="leading-snug">
            {t.send.allowRelay}
          </Label>
          <Hint id="allow-relay-description" class="m-0 leading-snug">
            {t.send.allowRelayHint(text ? "secret" : "file")}
          </Hint>
        </div>
      </div>
    </details>
  );
}
