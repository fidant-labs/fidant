// The receive page's steps for a transfer that ended without a file or a secret: declined, refused
// and failed.

import type { ComponentChildren } from "preact";
import { Button } from "#components/ui/button";
import { StepActions } from "../../components/step.tsx";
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

/** The step's button. The body above it ends with the space, which in a request's card would add up. */
function EndAction({
  variant,
  onClick,
  children,
}: {
  variant?: "outline";
  onClick(): void;
  children: ComponentChildren;
}) {
  return (
    <StepActions class="mt-0">
      <Button variant={variant} onClick={onClick}>
        {children}
      </Button>
    </StepActions>
  );
}

/** On a request, `onWaitAgain` takes the place of Show it again: the page waits for no one after a Decline (decision 0247). */
export function DeclinedStep({
  heading,
  onShowAgain,
  onWaitAgain,
}: {
  heading: HeadingTag;
  onShowAgain(): void;
  onWaitAgain: (() => void) | undefined;
}) {
  const { t } = useI18n();
  return (
    <>
      <Heading level={heading}>{t.receive.sent.declinedTitle}</Heading>
      <Lede>{onWaitAgain ? t.request.declinedBody : t.receive.declinedBody}</Lede>
      {onWaitAgain ? (
        <EndAction onClick={onWaitAgain}>{t.receive.waitAgain}</EndAction>
      ) : (
        <EndAction variant="outline" onClick={onShowAgain}>
          {t.receive.sent.showAgain}
        </EndAction>
      )}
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
        <EndAction onClick={onWaitAgain}>{t.receive.waitAgain}</EndAction>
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
        <EndAction onClick={onWaitAgain}>{t.receive.waitAgain}</EndAction>
      ) : (
        view.problem !== "browser" && (
          <EndAction onClick={onTryAgain}>{t.receive.tryAgain}</EndAction>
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
