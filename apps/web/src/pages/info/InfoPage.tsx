// About, Terms, Security and Apps: plain text pages whose content lives in i18n under the same key.
// Keep every sentence true of what the code does today, like the privacy page.

import { appIcon } from "#components/icons";
import { SectionLink } from "../../components/Link.tsx";
import { Page, TextSection } from "../../components/layout.tsx";
import { Lede } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { Sections } from "../../i18n/site-en.ts";

export function InfoPage({ page }: { page: "about" | "terms" | "security" | "apps" }) {
  const { t } = useI18n();
  const { title, lede, sections } = t[page];
  return (
    <Page>
      <h1>{title}</h1>
      <Lede>{lede}</Lede>
      <TextSections sections={sections} withAppIcons={page === "apps"} />
    </Page>
  );
}

/** The id of a text section, so a menu or a link can point at it. */
export const sectionId = (i: number) => `part-${i + 1}`;

/** A text page's sections of paragraphs, each with an optional link. */
export function TextSections({
  sections,
  withAppIcons = false,
}: {
  sections: Sections;
  withAppIcons?: boolean;
}) {
  return sections.map(({ heading, body, link }, i) => {
    const icon = withAppIcons && link ? appIcon(link[1], "size-7 shrink-0") : null;
    return (
      <TextSection
        key={heading}
        id={sectionId(i)}
        headingId={`${sectionId(i)}-heading`}
        class="scroll-mt-4"
        heading={
          icon ? (
            <span class="flex items-center gap-3">
              {icon}
              {heading}
            </span>
          ) : (
            heading
          )
        }
      >
        {body.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
        {link && <SectionLink link={link} />}
      </TextSection>
    );
  });
}
