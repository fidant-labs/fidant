// What a group request has collected, on its card (RequestLink.tsx): how many submissions came, Stop
// collecting, which asks first, Download answers (decision 0224), and each submission as plain text
// (decisions 0108 and 0116). The card
// keeps the submissions and moves the focus between Stop collecting and Keep collecting.

import { useMemo } from "preact/hooks";
import { Button } from "#components/ui/button";
import { Card, CardContent } from "#components/ui/card";
import { SubHeading } from "../../components/headings.tsx";
import { Hint } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { formatBytes } from "../../lib/format.ts";
import { SaveLink } from "../receive/ReceivedItem.tsx";
import type { Submission } from "../receive/ReceivePage.tsx";
import { answersCsv, csvSeparator } from "./answers-csv.ts";

export function Submissions({
  id,
  submissions,
  max,
  done,
  confirming,
  onConfirm,
  onSaved,
  onStop,
}: {
  /** The card's, which its elements' IDs start with: the card focuses the buttons by them. */
  id: string;
  /** In the order they came. */
  submissions: readonly Submission[];
  /** The link stops collecting at this many. */
  max: number;
  /** The link collects no more, so there is nothing to stop. */
  done: boolean;
  /** Stop collecting was pressed, and its question shows in its place. */
  confirming: boolean;
  /** Stop collecting was pressed, or with false Keep collecting. */
  onConfirm(shown: boolean): void;
  /** Download was pressed on a submission's item, by their places in the lists. */
  onSaved(submission: number, item: number): void;
  onStop(): void;
}) {
  const { t, lang } = useI18n();
  const a = t.request.group;
  const latest = submissions.at(-1);
  const csv = useMemo(
    () =>
      submissions.length > 0
        ? new Blob([answersCsv(submissions, a.csv.name, csvSeparator(lang))], { type: "text/csv" })
        : undefined,
    [submissions, lang],
  );
  return (
    <section aria-labelledby={`${id}-submissions`} class="mt-6">
      <SubHeading level="h3" id={`${id}-submissions`}>
        {a.heading}
      </SubHeading>
      <div class="flex flex-wrap items-center gap-3">
        <p class="m-0" role="status">
          {latest && <span class="sr-only">{a.latest(latest.from || t.common.sender)} </span>}
          {a.count(submissions.length, max)}
        </p>
        {!done && !confirming && (
          <Button id={`${id}-stop`} variant="outline" onClick={() => onConfirm(true)}>
            {a.stop}
          </Button>
        )}
        {csv && <SaveLink blob={csv} name={a.csv.file} label={a.csv.download} auto={false} />}
      </div>
      {csv && <Hint class="mt-2 mb-0">{a.csv.hint}</Hint>}
      {!done && confirming && (
        <fieldset class="m-0 mt-3 border-0 p-0">
          <legend class="mb-3 p-0">{a.confirm}</legend>
          <div class="flex flex-wrap items-center gap-3">
            <Button variant="outline" onClick={onStop}>
              {a.stopYes}
            </Button>
            <Button id={`${id}-keep`} onClick={() => onConfirm(false)}>
              {a.keep}
            </Button>
          </div>
        </fieldset>
      )}
      {submissions.some(({ items }) => items.some((item) => "blob" in item)) && (
        <Hint class="mt-3 mb-0">{t.receive.openTip}</Hint>
      )}
      {/* Plain text, never markup, and kept from the browser's translation service. */}
      <ol
        class="m-0 mt-4 flex list-none flex-col gap-4 p-0"
        translate={false}
        aria-labelledby={`${id}-submissions`}
      >
        {submissions.map((submission, i) => (
          <li key={i}>
            <Card>
              <CardContent>
                <p class="m-0 mb-2 text-[0.85rem] font-medium text-muted-foreground wrap-anywhere">
                  {t.receive.from(submission.from || t.common.sender)}
                  <span aria-hidden="true"> · </span>
                  {t.receive.notVerified}
                </p>
                <dl class="m-0 flex flex-col gap-2">
                  {submission.items.map((item, j) => (
                    <div key={j}>
                      <dt class="font-semibold wrap-anywhere">{item.label}</dt>
                      {"blob" in item ? (
                        // The sender's file name, as plain text; saved only on a click (decision 0116 point 3).
                        <dd class="m-0 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                          <span class="flex min-w-0 flex-wrap gap-x-1.5">
                            <span class="wrap-anywhere">{item.name}</span>
                            <span aria-hidden="true">·</span>
                            <span class="text-muted-foreground">
                              {formatBytes(item.size, lang)}
                            </span>
                          </span>
                          <SaveLink
                            blob={item.blob}
                            name={item.name}
                            label={t.receive.download}
                            auto={false}
                            onSave={() => onSaved(i, j)}
                          />
                        </dd>
                      ) : (
                        <dd class="m-0 whitespace-pre-wrap wrap-anywhere">{item.text}</dd>
                      )}
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>
    </section>
  );
}
