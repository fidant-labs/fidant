// About, Terms, Security and Apps: plain text pages whose content lives in i18n under the same key.
// Keep every sentence true of what the code does today, like the privacy page.

import { useI18n } from "../i18n/I18n.tsx";
import type { Sections } from "../i18n/site-en.ts";
import { lede, Page, SectionLink } from "../ui.tsx";

export function InfoPage({ page }: { page: "about" | "terms" | "security" | "apps" }) {
  const { t } = useI18n();
  const { title, lede: intro, sections } = t[page];
  return <TextPage title={title} intro={intro} sections={sections} />;
}

/** A plain text page: a title, a lede and sections of paragraphs, each with an optional link. */
export function TextPage({
  title,
  intro,
  sections,
}: {
  title: string;
  intro: string;
  sections: Sections;
}) {
  return (
    <Page>
      <h1>{title}</h1>
      <p class={lede}>{intro}</p>
      {sections.map(({ heading, body, link }) => (
        <section key={heading} class="mt-10">
          <h2 class="mb-3 text-[1.25rem] font-bold">{heading}</h2>
          {body.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
          {link && <SectionLink link={link} />}
        </section>
      ))}
    </Page>
  );
}
