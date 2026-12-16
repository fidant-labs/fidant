// /apps/slack and the two pages the server sends a browser to after Slack's install (decision 0032).
// The text lives in i18n/site-info-en.ts and i18n/site-info-sv.ts under the route's name, apart from
// what Slack and we see, under serverFacts.slack in i18n/site-en.ts and i18n/site-sv.ts.

import { SLACK_INSTALL_URL } from "@fidant/protocol";
import { cn } from "cn";
import { Icon, SlackLogo } from "#components/icons";
import { buttonVariants } from "#components/ui/button";
import { SectionTitle } from "../../components/headings.tsx";
import { SectionLink, TextLink } from "../../components/Link.tsx";
import { Page } from "../../components/layout.tsx";
import { Lede } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import { Facts } from "../privacy/PrivacyPage.tsx";

export function SlackPage({ page }: { page: "slack" | "slackInstalled" | "slackNotInstalled" }) {
  const { t } = useI18n();
  if (page === "slackInstalled") {
    const s = t.slackInstalled;
    return (
      <Page>
        <h1>{s.title}</h1>
        <Lede>{s.lede}</Lede>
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
        <Lede>{s.lede}</Lede>
        <p>{s.added}</p>
        <p>
          <TextLink href="/apps/slack">{s.again}</TextLink>
        </p>
      </Page>
    );
  }
  const s = t.slack;
  return (
    <main class="mx-auto max-w-4xl px-4 pt-32 pb-20 lg:pt-40">
      <p class="m-0 mb-4 text-[0.85rem] font-semibold tracking-wide text-muted-foreground uppercase">
        {s.eyebrow}
      </p>
      <h1 class="font-display-title max-w-3xl text-[2.6rem] leading-[1.05] sm:text-[4rem]">
        {s.title}
      </h1>
      <p class="mt-6 max-w-2xl text-[1.15rem] text-muted-foreground">{s.lede}</p>
      <div class="mt-8">
        <AddToSlack />
      </div>
      <p class="mt-4 max-w-2xl text-[0.9rem] text-muted-foreground">{s.approval}</p>

      <section class="mt-24" aria-labelledby="leaves-heading">
        <SectionTitle id="leaves-heading">{s.leavesHeading}</SectionTitle>
        <div class="grid gap-4 md:grid-cols-2">
          <Side
            heading={s.pastedHeading}
            items={s.pasted}
            icon="declined"
            class="border border-border bg-muted/40"
          />
          <Side
            heading={s.fidantHeading}
            items={s.fidant}
            icon="check"
            class="bg-foreground text-background"
          />
        </div>
        <p class="mt-4 max-w-2xl text-[0.9rem] text-muted-foreground">{s.leavesNote}</p>
      </section>

      <section class="mt-24" aria-labelledby="incident-heading">
        <SectionTitle id="incident-heading">{s.incidentHeading}</SectionTitle>
        <p class="m-0 max-w-2xl border-t border-border pt-8 text-[1.1rem]">
          <span class="font-display-title mb-3 block text-[3.5rem] leading-none sm:text-[5rem]">
            {s.incidentFigure}
          </span>
          {s.incident}
        </p>
        <p class="mt-4 max-w-2xl text-[0.9rem] text-muted-foreground">
          {s.sourcesLabel}{" "}
          {s.sources.map(([text, href], i) => (
            <span key={href}>
              {i > 0 && ", "}
              <a href={href} class="underline underline-offset-4">
                {text}
              </a>
            </span>
          ))}
        </p>
      </section>

      <section class="mt-24" aria-labelledby="how-heading">
        <SectionTitle id="how-heading">{s.stepsHeading}</SectionTitle>
        <ol class="m-0 grid list-none gap-4 p-0 md:grid-cols-3">
          {s.steps.map(([title, body], i) => (
            <li key={title} class="rounded-2xl border border-border p-6">
              <span class="font-mono text-muted-foreground tabular-nums">0{i + 1}</span>
              <h3 class="mt-3 mb-0 text-[1.1rem] font-semibold">{title}</h3>
              <p class="mb-0 text-muted-foreground">{body}</p>
            </li>
          ))}
        </ol>
        <h3 class="mt-10 mb-3 text-[1.1rem] font-semibold">{s.commandsHeading}</h3>
        <ul class="m-0 list-disc pl-6 [&>li]:my-1.5">
          {s.commands.map(([command, what]) => (
            <li key={command}>
              <code class="font-mono font-semibold">{command}</code> {what}
            </li>
          ))}
        </ul>
        <p class="mt-8 max-w-2xl border-l-2 border-foreground pl-4">{s.warning}</p>
        <SectionLink link={s.docsLink} />
      </section>

      <section class="mt-24" aria-labelledby="admin-heading">
        <SectionTitle id="admin-heading">{s.adminHeading}</SectionTitle>
        <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-3">
          {s.admin.map(([title, body], i) => (
            <li key={title} class="rounded-2xl border border-border p-6">
              <Icon name={ADMIN_ICONS[i] ?? "check"} class="size-6" />
              <h3 class="mt-4 mb-0 text-[1.1rem] font-semibold">{title}</h3>
              <p class="mb-0 text-muted-foreground">{body}</p>
            </li>
          ))}
        </ul>
        <SectionLink link={s.securityLink} />
      </section>

      <section class="mt-24 max-w-2xl" aria-labelledby="sees-heading">
        <SectionTitle id="sees-heading">{s.seesHeading}</SectionTitle>
        <Facts rows={t.serverFacts.slack} />
        <SectionLink link={s.privacyLink} />
      </section>

      <section
        class="mt-20 rounded-3xl bg-foreground px-6 py-10 text-background sm:px-12 sm:py-14"
        aria-labelledby="add-heading"
      >
        <h2
          id="add-heading"
          class="font-display-title m-0 text-[2rem] leading-tight sm:text-[2.6rem]"
        >
          {s.addHeading}
        </h2>
        <p class="mt-3 max-w-xl text-[1.1rem] opacity-80">{s.addBody}</p>
        <div class="mt-8">
          <AddToSlack inverted />
        </div>
        <p class="mt-6 mb-0 text-[0.9rem] opacity-70">{s.approval}</p>
      </section>
    </main>
  );
}

const ADMIN_ICONS = ["lock", "link", "eye"] as const;

function Side({
  heading,
  items,
  icon,
  class: cls,
}: {
  heading: string;
  items: readonly string[];
  icon: "check" | "declined";
  class: string;
}) {
  return (
    <div class={cn("rounded-2xl p-6 sm:p-8", cls)}>
      <h3 class="m-0 text-[1.25rem] font-semibold">{heading}</h3>
      <ul class="m-0 mt-5 list-none space-y-4 p-0">
        {items.map((item) => (
          <li key={item} class="flex gap-3">
            <Icon name={icon} class="mt-0.5 size-5" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The "Add to Slack" button, on /apps/slack and /how/slack. */
export function AddToSlack({ inverted }: { inverted?: boolean }) {
  const s = useI18n().t.slack;
  return (
    <a
      href={SLACK_INSTALL_URL}
      class={cn(
        buttonVariants({ size: "lg" }),
        "h-12 gap-3 px-6 text-base",
        inverted && "bg-background text-foreground hover:bg-background/90",
      )}
    >
      <SlackLogo />
      {s.add}
    </a>
  );
}
