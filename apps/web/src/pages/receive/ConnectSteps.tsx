// The receive page's steps before the offer: connecting, the emailed code and the safety number.

import type { Field } from "@fidant/transfer/form";
import { CONTACT_AFTER_MS } from "@fidant/transfer/receiver-controller";
import { useEffect, useId, useState } from "preact/hooks";
import { Icon } from "#components/icons";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { CheckNumber, useArmed } from "../../components/CheckNumber.tsx";
import { FormField, FormRows } from "../../components/form.tsx";
import { StepActions } from "../../components/step.tsx";
import { Hint, Lede, StepLabel } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { useNetwork } from "../../lib/use-network.ts";
import { Heading, ReceiveBox, Stage } from "./parts.tsx";
import type { HeadingTag, View } from "./view.ts";

export function ConnectingStep({
  view,
  heading,
  fields,
}: {
  view: Extract<View, { s: "connecting" }>;
  heading: HeadingTag;
  /** A request's form, when the page waits on one. */
  fields: readonly Field[] | undefined;
}) {
  const { t } = useI18n();
  const [long, setLong] = useState(false);
  const { offline, changes } = useNetwork();
  const offlineId = useId();
  useEffect(() => {
    if (!view.asking) {
      return;
    }
    const timer = setTimeout(() => setLong(true), CONTACT_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setLong(false);
    };
  }, [view.asking]);
  return fields ? (
    // In the request's card: what it waits for, field by field.
    <>
      <Heading level={heading}>
        {view.waiting ? t.receive.waiting.title : t.receive.connecting}
      </Heading>
      <Hint class="mt-1 mb-0 empty:sr-only" role="status">
        {view.asking && t.receive.askingRelay}
      </Hint>
      <Hint class="mt-1 mb-0 empty:sr-only" role="status">
        {view.asking && long && t.receive.askingLong}
      </Hint>
      <ul class="m-0 mt-3 flex list-none flex-col gap-2 p-0">
        {fields.map((f, i) => (
          <li key={i} class="flex items-center gap-2 wrap-anywhere">
            <Icon
              name={f.kind === "file" ? "file" : f.kind === "choice" ? "check" : "tag"}
              class="size-4 text-muted-foreground"
            />
            {f.label}
          </li>
        ))}
      </ul>
    </>
  ) : (
    <>
      {/* The offer's line with the sender's name, hidden, keeping its place. */}
      <StepLabel class="invisible wrap-anywhere">
        {t.receive.from(t.common.sender)} · {t.receive.notVerified}
      </StepLabel>
      <div class="mb-2">
        <Heading level={heading} class="m-0" aria-describedby={offline ? offlineId : undefined}>
          {view.waiting ? t.receive.waiting.title : t.receive.connecting}
        </Heading>
        {/* The first two changes are heard, not each time a network comes and goes. */}
        <p
          id={offlineId}
          class="mt-1 mb-0 text-muted-foreground empty:sr-only"
          role={changes > 2 ? undefined : "status"}
        >
          {offline && t.receive.ownNetwork.connecting}
        </p>
        <p class="sr-only" role="status">
          {!offline && changes > 0 && changes <= 2 && `${t.receive.ownNetwork.back.title}.`}
        </p>
        {/* Always there, so a screen reader announces the text when it appears. Focus stays put. */}
        <p class="mt-1 mb-0 text-muted-foreground empty:sr-only" role="status">
          {view.asking ? t.receive.askingRelay : view.waiting && t.receive.waiting.body}
        </p>
        <p class="mt-1 mb-0 text-muted-foreground empty:sr-only" role="status">
          {view.asking && long && t.receive.askingLong}
        </p>
      </div>
      {/* Where the offer will be, the same shape, so it arrives without the page jumping. Nothing to read. */}
      <ReceiveBox aria-hidden="true">
        <span class="flex items-center gap-3">
          <span class="size-8 flex-none animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
          {/* Two lines of text high, like the file's name and type. */}
          <span class="flex flex-1 flex-col">
            <span class="flex h-6 items-center">
              <span class="h-4 w-2/3 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            </span>
            <span class="flex h-6 items-center">
              <span class="h-4 w-1/3 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            </span>
          </span>
        </span>
        <Stage ruled>
          <span class="h-10 w-40 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
        </Stage>
      </ReceiveBox>
    </>
  );
}

export function VerifyStep({
  view,
  heading,
  onSendCode,
  onCode,
}: {
  view: Extract<View, { s: "verify" }>;
  heading: HeadingTag;
  onSendCode(): void;
  onCode(event: Event): void;
}) {
  const { t } = useI18n();
  const { verify } = t.receive;
  const isError = !view.sending && view.result !== undefined && view.result !== "sent";
  return (
    <>
      <Heading level={heading}>{verify.title}</Heading>
      <Lede>{verify.body(view.to)}</Lede>
      <StepActions>
        <Button variant={view.asked ? "outline" : "default"} onClick={onSendCode}>
          {verify.send}
        </Button>
      </StepActions>
      {view.asked && (
        <FormRows class="mt-6" onSubmit={onCode} noValidate>
          <FormField>
            <Label htmlFor="code">{verify.codeLabel}</Label>
            <Input
              id="code"
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              required
              className="w-36"
              aria-invalid={view.result === "wrong" ? "true" : "false"}
              aria-describedby="code-note"
            />
          </FormField>
          <StepActions class="mt-0">
            <Button type="submit">{verify.submit}</Button>
          </StepActions>
        </FormRows>
      )}
      <Hint id="code-note" class="mt-3" error={isError} aria-live="polite">
        {view.sending ? verify.sending : view.result && verify.results[view.result]}
      </Hint>
    </>
  );
}

export function CheckStep({
  view,
  heading,
  onCheck,
}: {
  view: Extract<View, { s: "check" }>;
  heading: HeadingTag;
  onCheck(matches: boolean): void;
}) {
  const { t } = useI18n();
  const { check } = t.receive;
  // A number can be swapped for another without a click, when the sender's connection dropped.
  const armed = useArmed(view.number);
  return (
    <>
      <Heading level={heading}>{check.heading}</Heading>
      <ReceiveBox>
        <div class="flex min-h-16 flex-col justify-center gap-4">
          <CheckNumber number={view.number} />
          {view.number && view.said === undefined && (
            <div>
              <p class="m-0">{check.read}</p>
              <Hint class="mt-1 mb-0">{t.send.check.tip}</Hint>
              <StepActions stack>
                <Button disabled={!armed} onClick={() => onCheck(true)}>
                  {check.matches}
                </Button>
                <Button variant="outline" disabled={!armed} onClick={() => onCheck(false)}>
                  {check.differs}
                </Button>
              </StepActions>
            </div>
          )}
          <Hint class="m-0 empty:sr-only" role="status">
            {view.said && check.waiting}
          </Hint>
        </div>
      </ReceiveBox>
      <Hint>{check.why}</Hint>
      <Hint>{check.expires}</Hint>
    </>
  );
}
