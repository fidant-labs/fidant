// The form of the send page's step 2, which adds a recipient, and the connection options under it.
// The page (SendPage.tsx) keeps their state, checks what is typed, adds the link and sets the relay.

import { MAX_ADDRESS } from "@fidant/protocol";
import { Alert, AlertDescription } from "#components/ui/alert";
import { Button, buttonVariants } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import type { Messages } from "../i18n/site-en.ts";
import { field, fieldError, formRows, hint, Link } from "../ui.tsx";

/** The kinds of link the sender can add, in the toggle's order. BankID joins as a third. */
const LINK_KINDS = ["plain", "check"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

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
      <form
        class={formRows}
        onSubmit={onSubmit}
        // A held Enter that started on the last Remove button lands here and would submit an empty name.
        onKeyDown={(event) => {
          if (event.repeat && event.key === "Enter") {
            event.preventDefault();
          }
        }}
        noValidate
      >
        <fieldset class="m-0 flex basis-full flex-col gap-2 border-0 p-0" disabled={off}>
          <legend class="mb-2 p-0 text-sm font-medium">{t.send.linkKind.label}</legend>
          {/* Native radios, so arrows move the choice; each lies unseen over its label, which wears the look of a toggle. */}
          <div class="flex w-fit max-w-full gap-0.5 rounded-xl border border-border p-0.5">
            {LINK_KINDS.map((kind) => (
              <label
                key={kind}
                class={`${buttonVariants({ variant: fields.linkKind === kind ? "secondary" : "ghost", size: "sm" })} relative has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50`}
              >
                <input
                  type="radio"
                  name="kind"
                  value={kind}
                  class="absolute inset-0 m-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
                  checked={fields.linkKind === kind}
                  onChange={() => onChange({ linkKind: kind })}
                  aria-describedby={
                    kind === "check" && fields.linkKind === "check" ? "check-hint" : undefined
                  }
                />
                {t.send.linkKind[kind]}
              </label>
            ))}
          </div>
        </fieldset>
        {!forChat && (
          <div class={`basis-full ${field}`}>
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
              <p id="name-error" class={fieldError}>
                {t.send.nameError[fields.nameError]}
              </p>
            )}
          </div>
        )}
        {mail && !forChat && (
          <div class={`basis-full ${field}`}>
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
                {fields.emailError && (
                  <p id="email-error" class={fieldError}>
                    {t.send.emailError}
                  </p>
                )}
              </>
            )}
          </div>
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
      </form>
      {!off && fields.linkKind === "check" && (
        <p id="check-hint" class={`mb-0 ${hint}`}>
          {t.send.check.hint(text ? "secret" : "file")}
        </p>
      )}
      {problem && (
        <p id="recipient-hint" class={hint}>
          {problem}
        </p>
      )}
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
          <p id="allow-relay-description" class={`m-0 leading-snug ${hint}`}>
            {t.send.allowRelayHint(text ? "secret" : "file")}
          </p>
        </div>
      </div>
    </details>
  );
}
