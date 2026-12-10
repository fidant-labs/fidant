// The receive page's steps before the offer: connecting, the emailed code and the safety number.

import type { Field } from "@fidant/transfer/form";
import { Icon } from "#components/icons";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { useI18n } from "../i18n/I18n.tsx";
import { CheckNumber, field, formRows, lede } from "../ui.tsx";
import {
  caption,
  fileBox,
  fromLabel,
  type HeadingTag,
  headingClass,
  stage,
  type View,
} from "./view.ts";

export function ConnectingStep({
  view,
  heading: Heading,
  fields,
}: {
  view: Extract<View, { s: "connecting" }>;
  heading: HeadingTag;
  /** A request's form, when the page waits on one. */
  fields: readonly Field[] | undefined;
}) {
  const { t } = useI18n();
  return fields ? (
    // In the request's card: what it waits for, field by field.
    <>
      <Heading class={headingClass[Heading]}>
        {view.waiting ? t.receive.waiting.title : t.receive.connecting}
      </Heading>
      <p class="mt-1 mb-0 text-[0.9rem] text-muted-foreground empty:sr-only" role="status">
        {view.asking && t.receive.askingRelay}
      </p>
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
      <p class={`${fromLabel} invisible`}>
        {t.receive.from(t.common.sender)} · {t.receive.notVerified}
      </p>
      <div class="mb-2">
        <Heading class={`${headingClass[Heading]} m-0`}>
          {view.waiting ? t.receive.waiting.title : t.receive.connecting}
        </Heading>
        {/* Always there, so a screen reader announces the text when it appears. Focus stays put. */}
        <p class="mt-1 mb-0 text-muted-foreground empty:sr-only" role="status">
          {view.asking ? t.receive.askingRelay : view.waiting && t.receive.waiting.body}
        </p>
      </div>
      {/* Where the offer will be, the same shape, so it arrives without the page jumping. Nothing to read. */}
      <div class={`${fileBox} flex flex-col gap-4`} aria-hidden="true">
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
        <span class={`${stage} border-t border-border pt-4`}>
          <span class="h-10 w-40 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
        </span>
      </div>
    </>
  );
}

export function VerifyStep({
  view,
  heading: Heading,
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
      <Heading class={headingClass[Heading]}>{verify.title}</Heading>
      <p class={lede}>{verify.body(view.to)}</p>
      <Button
        type="button"
        size="lg"
        variant={view.asked ? "outline" : "default"}
        onClick={onSendCode}
      >
        {verify.send}
      </Button>
      {view.asked && (
        <form class={`mt-6 ${formRows}`} onSubmit={onCode} noValidate>
          <div class={field}>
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
          </div>
          <Button type="submit" size="lg">
            {verify.submit}
          </Button>
        </form>
      )}
      <p
        id="code-note"
        class={isError ? "mt-3 text-destructive" : `mt-3 ${caption}`}
        aria-live="polite"
      >
        {view.sending ? verify.sending : view.result && verify.results[view.result]}
      </p>
    </>
  );
}

export function CheckStep({
  view,
  heading: Heading,
  onCheck,
}: {
  view: Extract<View, { s: "check" }>;
  heading: HeadingTag;
  onCheck(matches: boolean): void;
}) {
  const { t } = useI18n();
  const { check } = t.receive;
  return (
    <>
      <Heading class={headingClass[Heading]}>{check.heading}</Heading>
      <div class={`${fileBox} flex min-h-24 flex-col justify-center gap-4`}>
        <CheckNumber number={view.number} />
        {view.number && view.said === undefined && (
          <>
            <p class="m-0">{check.read}</p>
            <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button type="button" size="lg" onClick={() => onCheck(true)}>
                {check.matches}
              </Button>
              <Button type="button" size="lg" variant="outline" onClick={() => onCheck(false)}>
                {check.differs}
              </Button>
            </div>
          </>
        )}
        <p class={`m-0 empty:sr-only ${caption}`} role="status">
          {view.said && check.waiting}
        </p>
      </div>
      <p class={caption}>{check.why}</p>
      <p class={caption}>{check.expires}</p>
    </>
  );
}
