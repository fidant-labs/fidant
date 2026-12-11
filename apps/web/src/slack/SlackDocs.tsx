// /how/slack: how the Slack app works, one of the docs pages (DocsLayout). /apps/slack is its short
// page. The text lives in i18n/site-info-en.ts and i18n/site-info-sv.ts under slack, apart from
// what Slack and we see, under serverFacts.slack in i18n/site-en.ts and i18n/site-sv.ts.

import { useI18n } from "../i18n/I18n.tsx";
import { technicalText } from "../i18n/texts.ts";
import { DocsLayout } from "../pages/how/DocsLayout.tsx";
import { FullText } from "../pages/how/steps.tsx";
import { Facts } from "../pages/privacy/PrivacyPage.tsx";
import { lede, SectionLink } from "../ui.tsx";
import { AddToSlack } from "./AddToSlack.tsx";

const section = "mt-10 scroll-mt-4";
const h2 = "mb-3 text-[1.25rem] font-bold";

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
        <p class={lede}>{intro}</p>
        <section id="commands" class={section} aria-labelledby="commands-heading">
          <h2 class={h2} id="commands-heading">
            {s.commandsHeading}
          </h2>
          <ul class="list-disc pl-6 [&>li]:my-1.5">
            {s.commands.map(([command, what]) => (
              <li key={command}>
                <code class="font-mono font-semibold">{command}</code> {what}
              </li>
            ))}
          </ul>
          <p>{s.warning}</p>
        </section>
        <section id="detail" class={section} aria-labelledby="detail-heading">
          <h2 class={h2} id="detail-heading">
            {detail.heading}
          </h2>
          <FullText section={detail} />
        </section>
        <section id="sees" class={section} aria-labelledby="sees-heading">
          <h2 class={h2} id="sees-heading">
            {s.seesHeading}
          </h2>
          <Facts rows={t.serverFacts.slack} />
        </section>
        <section id="add" class={section} aria-labelledby="add-heading">
          <h2 class={h2} id="add-heading">
            {s.addHeading}
          </h2>
          <p>{s.addBody}</p>
          <AddToSlack />
          <p class="text-[0.9rem] text-muted-foreground">{s.approval}</p>
          <SectionLink link={s.privacyLink} />
        </section>
      </div>
    </DocsLayout>
  );
}
