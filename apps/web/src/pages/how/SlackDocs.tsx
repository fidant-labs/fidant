// /how/slack: how the Slack app works, one of the docs pages (DocsLayout). /apps/slack is its short
// page. The text lives in i18n/site-info-en.ts and i18n/site-info-sv.ts under slack, apart from
// what Slack and we see, under serverFacts.slack in i18n/site-en.ts and i18n/site-sv.ts.

import { SectionLink } from "../../components/Link.tsx";
import { TextSection } from "../../components/layout.tsx";
import { Lede } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { technicalText } from "../../i18n/texts.ts";
import { AddToSlack } from "../apps/AddToSlack.tsx";
import { Facts } from "../privacy/PrivacyPage.tsx";
import { DocsLayout } from "./DocsLayout.tsx";
import { FullText } from "./steps.tsx";

export function SlackDocs() {
  const { t, lang } = useI18n();
  const { title, lede: intro } = technicalText(lang).how.docs.slack;
  const s = t.slack;
  // The full account of the commands, which /how/file only sums up and links to.
  const detail = technicalText(lang).sections.slack;
  const headings = [
    { id: "commands", heading: s.commandsHeading },
    { id: "detail", heading: detail.heading },
    { id: "sees", heading: s.seesHeading },
    { id: "add", heading: s.addHeading },
  ];
  return (
    <DocsLayout href="/how/slack" headings={headings}>
      <div class="max-w-2xl">
        <h1>{title}</h1>
        <Lede>{intro}</Lede>
        <TextSection
          id="commands"
          headingId="commands-heading"
          class="scroll-mt-4"
          heading={s.commandsHeading}
        >
          <ul class="list-disc pl-6 [&>li]:my-1.5">
            {s.commands.map(([command, what]) => (
              <li key={command}>
                <code class="font-mono font-semibold">{command}</code> {what}
              </li>
            ))}
          </ul>
          <p>{s.warning}</p>
        </TextSection>
        <TextSection
          id="detail"
          headingId="detail-heading"
          class="scroll-mt-4"
          heading={detail.heading}
        >
          <FullText section={detail} />
        </TextSection>
        <TextSection id="sees" headingId="sees-heading" class="scroll-mt-4" heading={s.seesHeading}>
          <Facts rows={t.serverFacts.slack} />
        </TextSection>
        <TextSection id="add" headingId="add-heading" class="scroll-mt-4" heading={s.addHeading}>
          <p>{s.addBody}</p>
          <AddToSlack />
          <p class="text-[0.9rem] text-muted-foreground">{s.approval}</p>
          <SectionLink link={s.privacyLink} />
        </TextSection>
      </div>
    </DocsLayout>
  );
}
