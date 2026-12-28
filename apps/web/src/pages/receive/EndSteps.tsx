// The receive page's steps for a transfer that ended without a file or a secret: declined, refused
// and failed.

import type { ComponentChildren } from "preact";
import { Button } from "#components/ui/button";
import { StepActions } from "../../components/step.tsx";
import { Hint, Lede, Problem } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { useNetwork } from "../../lib/use-network.ts";
import { Heading } from "./parts.tsx";
import { problemText } from "./problem-text.ts";
import type { HeadingTag, View } from "./view.ts";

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

export function DeclinedStep({
  heading,
  onShowAgain,
}: {
  heading: HeadingTag;
  onShowAgain(): void;
}) {
  const { t } = useI18n();
  return (
    <>
      <Heading level={heading}>{t.receive.sent.declinedTitle}</Heading>
      <Lede>{t.receive.declinedBody}</Lede>
      <EndAction variant="outline" onClick={onShowAgain}>
        {t.receive.sent.showAgain}
      </EndAction>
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
      <Problem {...problemText(t, view, false)} heading={heading} />
      {(view.problem === "senderLeft" || view.problem === "requestSenderOutdated") && (
        <EndAction onClick={onWaitAgain}>{t.receive.waitAgain}</EndAction>
      )}
    </>
  );
}

/** What ended while this device was offline, and that it is back. */
function OfflineProblem({ body, heading }: { body: string; heading: HeadingTag }) {
  const { t } = useI18n();
  const { offline, changes } = useNetwork();
  const { title, back } = t.receive.ownNetwork;
  const shown = offline ? { title, body } : back;
  return (
    <>
      <Problem {...shown} heading={heading} quiet={changes > 0} neutral={!offline} />
      {/* Heard once: a network that comes and goes changes only what is seen. */}
      <p class="sr-only" role="status">
        {changes === 1 && `${shown.title}. ${shown.body}`}
      </p>
    </>
  );
}

export function FailedStep({
  view,
  heading,
  request,
  onTryAgain,
  onWaitAgain,
}: {
  view: Extract<View, { s: "failed" }>;
  heading: HeadingTag;
  /** On the Request a file page. */
  request: boolean;
  onTryAgain(): void;
  onWaitAgain(): void;
}) {
  const { t } = useI18n();
  const problem = problemText(t, view, request);
  return (
    <>
      {view.offline && problem.offline ? (
        <OfflineProblem body={problem.offline} heading={heading} />
      ) : (
        <Problem {...problem} heading={heading} />
      )}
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
