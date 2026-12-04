// About, Terms, Security and Apps: plain text pages whose content lives in i18n under the same key.
// Keep every sentence true of what the code does today, like the privacy page.

import { cn } from "cn";
import { appIcon } from "#components/icons";
import { DocsLayout } from "../how/DocsLayout.tsx";
import { useI18n } from "../i18n/I18n.tsx";
import type { Sections } from "../i18n/site-en.ts";
import { lede, Page, SectionLink } from "../ui.tsx";

export function InfoPage({ page }: { page: "about" | "terms" | "security" | "apps" }) {
  const { t } = useI18n();
  const { title, lede: intro, sections } = t[page];
  if (page === "security") {
    // Security is one of the docs pages, with their side menu.
    return (
      <DocsLayout
        href="/security"
        headings={sections.map(({ heading }, i) => ({ id: sectionId(i), heading }))}
      >
        <div class="max-w-2xl">
          <h1>{title}</h1>
          <p class={lede}>{intro}</p>
          <TextSections sections={sections} />
        </div>
      </DocsLayout>
    );
  }
  return (
    <TextPage title={title} intro={intro} sections={sections} withAppIcons={page === "apps"} />
  );
}

/** A plain text page: a title, a lede and sections of paragraphs, each with an optional link. */
export function TextPage({
  title,
  intro,
  sections,
  withAppIcons = false,
}: {
  title: string;
  intro: string;
  sections: Sections;
  /** Show the app's icon before the heading of a section that links to an app's page. */
  withAppIcons?: boolean;
}) {
  return (
    <Page>
      <h1>{title}</h1>
      <p class={lede}>{intro}</p>
      <TextSections sections={sections} withAppIcons={withAppIcons} />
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
      <section key={heading} id={sectionId(i)} class="mt-10 scroll-mt-20">
        <h2 class={cn("mb-3 text-[1.25rem] font-bold", icon && "flex items-center gap-3")}>
          {icon}
          {heading}
        </h2>
        {body.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
        {link && <SectionLink link={link} />}
      </section>
    );
  });
}
