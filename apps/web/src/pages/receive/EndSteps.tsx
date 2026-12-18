// The receive page's steps for a transfer that ended without a file or a secret: declined, refused
// and failed.

import { Button } from "#components/ui/button";
import { Hint, Lede, Problem } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { Messages } from "../../i18n/site-en.ts";
import { Heading } from "./parts.tsx";
import type { HeadingTag, ProblemKey, View } from "./view.ts";

type ProblemText = { title: string; body: string; detail?: string };

function problemText(
  t: Messages,
  view: { problem: ProblemKey; text?: boolean; bundle?: true },
): ProblemText {
  const problems: Record<ProblemKey, ProblemText> = view.text
    ? { ...t.receive.problems, ...t.secret.problems }
    : view.bundle
      ? { ...t.receive.problems, ...t.receive.sent.problems }
      : t.receive.problems;
  return problems[view.problem];
}

function WaitAgain({ onClick }: { onClick(): void }) {
  const { t } = useI18n();
  return (
    <Button type="button" size="lg" onClick={onClick}>
      {t.receive.waitAgain}
    </Button>
  );
}

export function DeclinedStep({
  view,
  heading,
  onShowAgain,
}: {
  view: Extract<View, { s: "declined" }>;
  heading: HeadingTag;
  onShowAgain(): void;
}) {
  const { t } = useI18n();
  return (
    <>
      <Heading level={heading}>
        {view.bundle ? t.receive.sent.declinedTitle : t.receive.declinedTitle}
      </Heading>
      <Lede>{t.receive.declinedBody}</Lede>
      <Button type="button" size="lg" variant="outline" onClick={onShowAgain}>
        {view.bundle ? t.receive.sent.showAgain : t.receive.showAgain}
      </Button>
    </>
  );
}

export function RefusedStep({
  view,
  heading,
  onWaitAgain,
}: {
  view: Extract<View, { s: "refused" }>;
  heading: HeadingTag;
  onWaitAgain(): void;
}) {
  const { t } = useI18n();
  return (
    <>
      <Problem {...problemText(t, view)} heading={heading} />
      {(view.problem === "senderLeft" || view.problem === "requestSenderOutdated") && (
        <WaitAgain onClick={onWaitAgain} />
      )}
    </>
  );
}

export function FailedStep({
  view,
  heading,
  onTryAgain,
  onWaitAgain,
}: {
  view: Extract<View, { s: "failed" }>;
  heading: HeadingTag;
  onTryAgain(): void;
  onWaitAgain(): void;
}) {
  const { t } = useI18n();
  const problem = problemText(t, view);
  return (
    <>
      <Problem {...problem} heading={heading} />
      {/* A retry in the same browser fails the same way: the page finds the browser can't connect before it joins, every time. */}
      {view.problem === "taken" ? (
        <WaitAgain onClick={onWaitAgain} />
      ) : (
        view.problem !== "browser" && (
          <Button type="button" size="lg" onClick={onTryAgain}>
            {t.receive.tryAgain}
          </Button>
        )
      )}
      {problem.detail && (
        <Hint class="mt-8">
          {t.receive.whatHappened}: {problem.detail}
        </Hint>
      )}
    </>
  );
}
