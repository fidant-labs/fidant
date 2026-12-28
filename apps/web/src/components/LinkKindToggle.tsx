// The "Verification" toggle: on the send page and the Request a file page it picks the kind of the next
// link (docs/decisions/0034-verification-toggle.md), and on the submit page whether its user compares
// the safety number before anything is sent (0127).

import { buttonVariants } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";

/** The kinds of link, in the toggle's order: the link alone, or a safety number too. BankID joins as a third. */
const LINK_KINDS = ["plain", "check"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export function LinkKindToggle({
  name,
  value,
  hintId,
  disabled,
  class: className,
  onChange,
}: {
  /** The radios' group name. */
  name: string;
  value: LinkKind;
  /** The ID of the hint on the page about the picked kind, while one shows. */
  hintId: string | undefined;
  disabled: boolean;
  /** Its place in the form around it. */
  class: string;
  onChange(kind: LinkKind): void;
}) {
  const { t } = useI18n();
  return (
    <fieldset class={`m-0 ${className} flex flex-col gap-2 border-0 p-0`} disabled={disabled}>
      <legend class="mb-2 p-0 text-sm font-medium">{t.send.linkKind.label}</legend>
      {/* Native radios, so arrows move the choice; each lies unseen over its label, which wears the look of a toggle. */}
      <div class="flex w-fit max-w-full flex-wrap gap-0.5 rounded-xl border border-border p-0.5">
        {LINK_KINDS.map((kind) => (
          <label
            key={kind}
            class={`${buttonVariants({ variant: value === kind ? "secondary" : "ghost", size: "sm" })} relative has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50`}
          >
            <input
              type="radio"
              name={name}
              value={kind}
              class="absolute inset-0 m-0 cursor-pointer opacity-0 disabled:cursor-not-allowed"
              checked={value === kind}
              onChange={() => onChange(kind)}
              aria-describedby={value === kind ? hintId : undefined}
            />
            {t.send.linkKind[kind]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
