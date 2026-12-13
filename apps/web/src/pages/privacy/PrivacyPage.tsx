import type { ComponentChildren, JSX } from "preact";
import { Card, CardContent } from "#components/ui/card";
import { SectionLink, TextLink } from "../../components/Link.tsx";
import { Page } from "../../components/layout.tsx";
import { Lede } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";

// The privacy notice: short and plain, for people who aren't technical. The explaining lives on the
// /how pages. Keep every sentence true of what the code does today: docs/how-fidant-works.md is the
// source of truth, checked against apps/server/src/signaling.ts and apps/server/src/mail.ts.
// The text lives in i18n/site-info-en.ts and i18n/site-info-sv.ts under `privacy`, apart from its
// two lists, which the landing page shows too: i18n/site-en.ts and i18n/site-sv.ts, `serverFacts`.

export function Facts({ rows }: { rows: ReadonlyArray<readonly [string, string]> }) {
  return (
    <Card>
      <CardContent>
        <dl class="divide-y divide-border">
          {rows.map(([term, value]) => (
            <div key={term} class="py-3 first:pt-0 last:pb-0">
              <dt class="font-semibold">{term}</dt>
              <dd class="mt-0.5 text-muted-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

/** A titled part of the privacy page, and of the Slack docs page that shows its facts. */
export function TextSection({
  headingId,
  heading,
  class: extra = "",
  children,
  ...props
}: Omit<JSX.IntrinsicElements["section"], "class"> & {
  headingId: string;
  heading: ComponentChildren;
  class?: string;
}) {
  return (
    <section {...props} class={`mt-10 ${extra}`} aria-labelledby={headingId}>
      <h2 class="mb-3 text-[1.25rem] font-bold" id={headingId}>
        {heading}
      </h2>
      {children}
    </section>
  );
}

export function PrivacyPage() {
  const { t } = useI18n();
  const p = t.privacy;
  return (
    <Page>
      <h1>{p.title}</h1>
      <Lede>{p.lede}</Lede>

      <TextSection headingId="never-heading" heading={p.neverHeading}>
        <Facts rows={t.serverFacts.never} />
      </TextSection>

      <TextSection headingId="sees-heading" heading={p.seesHeading}>
        <Facts rows={t.serverFacts.sees} />
      </TextSection>

      <TextSection headingId="keep-heading" heading={p.keepHeading}>
        <p>{p.keep}</p>
        <Facts
          rows={Object.values(p.logFields).map(([what, why]) => [
            what.charAt(0).toUpperCase() + what.slice(1),
            why,
          ])}
        />
        <p class="mt-4">{p.logRetention}</p>
        <p class="mt-4">{p.relayLog}</p>
        <p class="mt-4">{p.relayMail}</p>
      </TextSection>

      <TextSection headingId="limits-heading" heading={p.limitsHeading}>
        <ul class="list-disc pl-6 [&>li]:my-2.5">
          {p.limits.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
        <SectionLink link={p.limitsLink} />
      </TextSection>

      <TextSection headingId="check-heading" heading={p.checkHeading}>
        <p>{p.check}</p>
        {p.checkLinks.map((link) => (
          <SectionLink key={link[1]} link={link} />
        ))}
      </TextSection>

      <TextSection headingId="contact-heading" heading={p.contactHeading}>
        <p>
          {p.contact} <TextLink href="mailto:privacy@fidant.se">privacy@fidant.se</TextLink>.
        </p>
      </TextSection>
    </Page>
  );
}
