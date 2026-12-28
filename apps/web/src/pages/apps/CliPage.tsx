// /apps/cli: the CLI's short page. How it works is at /how/cli (CliDocs.tsx).

import { SectionLink } from "../../components/Link.tsx";
import { Page } from "../../components/layout.tsx";
import { Lede } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";

export function CliPage() {
  const c = useI18n().t.cli;
  return (
    <Page>
      <h1>{c.title}</h1>
      <Lede>{c.lede}</Lede>
      {c.points.map(([heading, body]) => (
        <section key={heading} class="mt-8">
          <h2 class="mb-2 text-[1.15rem] font-bold">{heading}</h2>
          <p class="mt-0">{body}</p>
        </section>
      ))}
      <section class="mt-10">
        <h2 class="mb-3 text-[1.25rem] font-bold">{c.installHeading}</h2>
        <pre class="overflow-x-auto rounded-lg border border-border p-4 font-mono text-[0.95rem]">
          <code>{c.install}</code>
        </pre>
        <p>{c.installIntel}</p>
      </section>
      <SectionLink link={c.docsLink} />
    </Page>
  );
}
