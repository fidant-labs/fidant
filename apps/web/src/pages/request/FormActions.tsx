// What the Request a file page's step 1 offers under its form (FormBuilder.tsx): Continue, and Copy
// template link, which copies the form's fields and step 2's current pick as a template link
// (decisions 0119 and 0123) or shows it when the clipboard refuses, then where its format is.

import { templateFragment } from "@fidant/transfer/form";
import { useEffect, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { SwapLabel, useCopyNote } from "../../components/copy.tsx";
import { Hint } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { Draft } from "./FormBuilder.tsx";

export function FormActions({
  id,
  draft,
  locked,
  group,
  onContinue,
}: {
  /** The page's, which its elements' IDs start with. */
  id: string;
  /** The form's fields, and why they can't go yet, or "". */
  draft: Draft;
  /** A link was made, so the form can't change and Continue is off. */
  locked: boolean;
  /** Step 2's pick of who submits, which the template link takes along. */
  group: boolean;
  onContinue(): void;
}) {
  const { t } = useI18n();
  const a = t.request.form;
  const { note, copy } = useCopyNote();
  // The note clears after 4 s; the fallback link stays until a copy works.
  const [copyFailed, setCopyFailed] = useState(false);
  useEffect(() => {
    if (note) {
      setCopyFailed(note === "failed");
    }
  }, [note]);
  // A function, since the prerender has no location. Always /request, also on /sv/be-om:
  // prepaint.js sends a Swedish browser on with the fragment.
  const templateUrl = () =>
    `${location.origin}/request${templateFragment({ fields: draft.fields, group })}`;
  return (
    <>
      <div class="mt-6 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button
          type="button"
          size="lg"
          disabled={draft.why !== "" || locked}
          aria-describedby={draft.why ? `${id}-why` : undefined}
          onClick={onContinue}
        >
          {t.send.continue}
        </Button>
        <Button
          type="button"
          size="lg"
          variant="outline"
          disabled={draft.why !== ""}
          aria-describedby={draft.why ? `${id}-why` : undefined}
          onClick={() => copy(templateUrl())}
        >
          <SwapLabel idle={a.copyTemplate} active={a.templateNote.copied} on={note === "copied"} />
        </Button>
        <span
          class={`text-[0.85rem] text-muted-foreground ${note === "copied" ? "sr-only" : ""}`}
          role="status"
        >
          {note && a.templateNote[note]}
        </span>
      </div>
      {/* Once a copy has failed, so the requester can copy it by hand. Text, not a link. */}
      {copyFailed && draft.why === "" && (
        <output class="mt-2 block font-mono text-[0.7rem] wrap-anywhere text-muted-foreground select-all">
          {templateUrl()}
        </output>
      )}
      {/* Always there, so a screen reader announces why Continue is off. */}
      <Hint id={`${id}-why`} class="mt-2 empty:sr-only" role="status">
        {draft.why && a[draft.why]}
      </Hint>
      {/* Not Link, which shows the not-found page for a file. A new tab keeps the form. */}
      <Hint class="mt-4 mb-0">
        {a.templateFormat}{" "}
        <a
          href="/request-template.txt"
          target="_blank"
          rel="noopener"
          class="rounded-sm underline underline-offset-4"
        >
          /request-template.txt
        </a>
        .
      </Hint>
    </>
  );
}
