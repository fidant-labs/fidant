// /how/cli: how the `fidant` command works, one of the docs pages (DocsLayout). Its title and lede
// are in site-en.ts and site-sv.ts (how.docs.cli), its sections in the technical text (en.ts and
// sv.ts). /apps/cli is the command's short page.
// A reader's version of the command's parts of docs/how-fidant-works.md: change both together.

import { DocsLayout } from "../how/DocsLayout.tsx";
import { useI18n } from "../i18n/I18n.tsx";
import { technicalText } from "../i18n/texts.ts";
import { sectionId, TextSections } from "../info/InfoPage.tsx";
import { lede } from "../ui.tsx";

export function CliDocs() {
  const { t, lang } = useI18n();
  const { title, lede: intro } = t.how.docs.cli;
  const { sections } = technicalText(lang).cli;
  return (
    <DocsLayout
      href="/how/cli"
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
