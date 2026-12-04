// /apps/cli: the `fidant` command's page. Its title and lede are in site-en.ts and site-sv.ts, its
// sections in the technical text (en.ts and sv.ts), which App's loadRoute loads before it shows.
// A reader's version of the command's parts of docs/how-fidant-works.md: change both together.

import { useI18n } from "../i18n/I18n.tsx";
import { technicalText } from "../i18n/texts.ts";
import { TextPage } from "../info/InfoPage.tsx";

export function CliPage() {
  const { t, lang } = useI18n();
  return (
    <TextPage title={t.cli.title} intro={t.cli.lede} sections={technicalText(lang).cli.sections} />
  );
}
