// About, Terms, Security and Apps: plain text pages whose content lives in i18n under the same key.
// Keep every sentence true of what the code does today, like the privacy page.

import { cn } from "cn";
import type { ComponentChild } from "preact";
import { SlackLogo, TerminalIcon } from "#components/icons";
import { useI18n } from "../i18n/I18n.tsx";
import type { Sections } from "../i18n/site-en.ts";
import { lede, Page, SectionLink } from "../ui.tsx";

export function InfoPage({ page }: { page: "about" | "terms" | "security" | "apps" }) {
  const { t } = useI18n();
  const { title, lede: intro, sections } = t[page];
  return (
    <TextPage
      title={title}
      intro={intro}
      sections={sections}
      icons={page === "apps" ? APP_ICONS : undefined}
    />
  );
}

/** The Apps page's icon for each section, by the page its link opens. */
const APP_ICONS: Readonly<Record<string, ComponentChild>> = {
  "/apps/slack": <SlackLogo class="size-7 shrink-0" />,
  "/apps/cli": <TerminalIcon class="size-7 shrink-0" />,
};

/** A plain text page: a title, a lede and sections of paragraphs, each with an optional link. */
export function TextPage({
  title,
  intro,
  sections,
  icons,
}: {
  title: string;
  intro: string;
  sections: Sections;
  /** An icon to show before a section's heading, keyed by the section's link. */
  icons?: Readonly<Record<string, ComponentChild>> | undefined;
}) {
  return (
    <Page>
      <h1>{title}</h1>
      <p class={lede}>{intro}</p>
      {sections.map(({ heading, body, link }) => {
        const icon = link && icons?.[link[1]];
        return (
          <section key={heading} class="mt-10">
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
      })}
    </Page>
  );
}
