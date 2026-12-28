// The form of the Request a file page's step 2, which makes a request link: who submits, a group's
// limit or a one-person link's verification, and the link's name. The page (RequestPage.tsx) keeps
// its fields, checks what is typed and adds the link.

import { MAX_SUBMISSIONS } from "@fidant/transfer/group-caps";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { FormField } from "../../components/form.tsx";
import { type LinkKind, LinkKindToggle } from "../../components/LinkKindToggle.tsx";
import { StepActions } from "../../components/step.tsx";
import { FieldError, Hint } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";

/** What the form holds. Every field but the name keeps its value between adds. */
export type LinkFields = {
  /** Who submits: a group, or one person. */
  group: boolean;
  /** A one-person link's verification; a group link has none (decision 0120). */
  verify: LinkKind;
  /** A group link's limit as typed (decision 0138). */
  max: string;
  maxError: boolean;
  /**
   * The next link's name, only ever on the page; left empty, it is the placeholder: the next
   * Person n or Group n, counted per kind over the tab's links, skipping names in use.
   */
  name: string;
  nameError: "" | "taken";
};

export function LinkForm({
  id,
  fields,
  onChange,
  onSubmit,
  placeholder,
  full,
  why,
}: {
  /** The page's, which its elements' IDs start with: the page moves focus to some of them. */
  id: string;
  fields: LinkFields;
  onChange(patch: Partial<LinkFields>): void;
  onSubmit(event: Event): void;
  /** The name a link left unnamed gets. */
  placeholder: string;
  /** As many links wait as may, so every control is off. */
  full: boolean;
  /** Why Add link is off, "" while it is on. */
  why: string;
}) {
  const { t } = useI18n();
  const a = t.request.form;
  return (
    <form class="m-0" onSubmit={onSubmit} noValidate>
      <fieldset class="m-0 mt-4 border-0 p-0" disabled={full}>
        <legend class="mb-1 p-0 font-semibold">{a.who}</legend>
        <div class="flex flex-wrap gap-x-6">
          {([false, true] as const).map((value) => (
            <label key={String(value)} class="flex items-center gap-2 py-2">
              <input
                type="radio"
                name={`${id}-who`}
                class="size-4 accent-primary"
                checked={fields.group === value}
                onChange={() => onChange({ group: value })}
              />
              {value ? a.whoGroup : a.whoOne}
            </label>
          ))}
        </div>
      </fieldset>
      {fields.group && <Hint class="mt-2 mb-0">{a.groupNote}</Hint>}
      {fields.group && (
        <FormField class="mt-6">
          <Label id={`${id}-max-label`} htmlFor={`${id}-max`}>
            {a.max}
          </Label>
          <div class="flex items-center gap-2">
            <Input
              id={`${id}-max`}
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_SUBMISSIONS}
              step={1}
              className="w-20"
              disabled={full}
              value={fields.max}
              onInput={(event) => onChange({ max: event.currentTarget.value, maxError: false })}
              aria-labelledby={`${id}-max-label ${id}-max-unit`}
              aria-invalid={fields.maxError ? "true" : "false"}
              aria-describedby={`${fields.maxError ? `${id}-max-error ` : ""}${id}-max-hint`}
            />
            <span id={`${id}-max-unit`}>{a.maxUnit}</span>
          </div>
          {fields.maxError && (
            <FieldError id={`${id}-max-error`}>{a.maxError(MAX_SUBMISSIONS)}</FieldError>
          )}
          <Hint id={`${id}-max-hint`} class="m-0">
            {a.maxHint}
          </Hint>
        </FormField>
      )}
      {/* The send page's toggle (decision 0034), for a one-person link only (decision 0120). */}
      {!fields.group && (
        <LinkKindToggle
          name={`${id}-verify`}
          value={fields.verify}
          hintId={fields.verify === "check" ? `${id}-number-hint` : undefined}
          disabled={full}
          class="mt-6"
          onChange={(verify) => onChange({ verify })}
        />
      )}
      {!fields.group && fields.verify === "check" && (
        <Hint id={`${id}-number-hint`} class="mt-2 mb-0">
          {a.numberHint}
        </Hint>
      )}
      <FormField class="mt-6">
        <Label htmlFor={`${id}-name`}>
          {a.name} <span class="font-normal text-muted-foreground">{t.send.optional}</span>
        </Label>
        <Input
          id={`${id}-name`}
          type="text"
          autoComplete="off"
          disabled={full}
          maxLength={100}
          placeholder={placeholder}
          value={fields.name}
          onInput={(event) => onChange({ name: event.currentTarget.value, nameError: "" })}
          aria-invalid={fields.nameError ? "true" : "false"}
          aria-describedby={`${fields.nameError ? `${id}-name-error ` : ""}${id}-name-hint`}
        />
        {fields.nameError && (
          <FieldError id={`${id}-name-error`}>{t.send.nameError[fields.nameError]}</FieldError>
        )}
        <Hint id={`${id}-name-hint`} class="m-0">
          {a.nameHint}
        </Hint>
      </FormField>
      <StepActions>
        <Button
          type="submit"
          disabled={why !== ""}
          aria-describedby={why ? `${id}-create-why` : undefined}
        >
          {a.addLink}
        </Button>
      </StepActions>
      {/* Always there, so a screen reader announces why Add link turned off. */}
      <Hint id={`${id}-create-why`} class="mt-2 empty:sr-only" role="status">
        {why}
      </Hint>
    </form>
  );
}
