// /apps/slack and the two pages the server sends a browser to after Slack's install (decision 0032).
// The text lives in i18n/site-en.ts and i18n/site-sv.ts under the route's name.

import { SLACK_INSTALL_URL } from "@fidant/protocol";
import { cn } from "cn";
import { SlackLogo } from "#components/icons";
import { buttonVariants } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";
import { Link, lede, Page, SectionLink } from "../ui.tsx";

export function SlackPage({ page }: { page: "slack" | "slackInstalled" | "slackNotInstalled" }) {
  const { t } = useI18n();
  if (page === "slackInstalled") {
    const s = t.slackInstalled;
    return (
      <Page>
        <h1>{s.title}</h1>
        <p class={lede}>{s.lede}</p>
        {s.body.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </Page>
    );
  }
  if (page === "slackNotInstalled") {
    const s = t.slackNotInstalled;
    return (
      <Page>
        <h1>{s.title}</h1>
        <p class={lede}>{s.lede}</p>
        <p>{s.added}</p>
        <p>
          <Link href="/apps/slack" class="font-medium underline underline-offset-4">
            {s.again}
          </Link>
        </p>
      </Page>
    );
  }
  const s = t.slack;
  return (
    <Page>
      <h1>{s.title}</h1>
      <p class={lede}>{s.lede}</p>
      <ul class="list-disc pl-6 [&>li]:my-1.5">
        {s.commands.map(([command, what]) => (
          <li key={command}>
            <code class="font-mono font-semibold">{command}</code> {what}
          </li>
        ))}
      </ul>
      <AddToSlack />
      <SectionLink link={s.docsLink} />
    </Page>
  );
}

export function AddToSlack() {
  const s = useI18n().t.slack;
  return (
    <>
      <p>
        <a
          href={SLACK_INSTALL_URL}
          class={cn(
            buttonVariants({ variant: "outline", size: "lg" }),
            "h-12 gap-3 px-6 text-base",
          )}
        >
          <SlackLogo />
          {s.add}
        </a>
      </p>
      <p class="mt-0 text-[0.9rem] text-muted-foreground">{s.approval}</p>
    </>
  );
}
