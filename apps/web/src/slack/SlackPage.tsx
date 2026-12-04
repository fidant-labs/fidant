// /slack and the two pages the server sends a browser to after Slack's install (decision 0032).
// The text lives in i18n/site-en.ts and i18n/site-sv.ts under the route's name.

import { SLACK_INSTALL_URL } from "@fidant/protocol";
import { cn } from "cn";
import { buttonVariants } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";
import { Facts } from "../privacy/PrivacyPage.tsx";
import { display, Icon, Link, lede, Page, SectionLink } from "../ui.tsx";

const h2 = `${display} m-0 mb-6 text-[1.75rem] sm:text-[2.1rem]`;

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
          <Link href="/slack" class="font-medium underline underline-offset-4">
            {s.again}
          </Link>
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
      <h1 class={`${display} max-w-3xl text-[2.6rem] leading-[1.05] sm:text-[4rem]`}>{s.title}</h1>
      <p class="mt-6 max-w-2xl text-[1.15rem] text-muted-foreground">{s.lede}</p>
      <div class="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
        <AddToSlack />
        <a href="#how-heading" class="rounded-sm font-medium underline underline-offset-4">
          {s.how}
        </a>
      </div>
      <p class="mt-4 max-w-2xl text-[0.9rem] text-muted-foreground">{s.approval}</p>

      <section class="mt-24" aria-labelledby="leaves-heading">
        <h2 id="leaves-heading" class={h2}>
          {s.leavesHeading}
        </h2>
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
        <h2 id="incident-heading" class={h2}>
          {s.incidentHeading}
        </h2>
        <p class="m-0 max-w-2xl border-t border-border pt-8 text-[1.1rem]">
          <span class={`${display} mb-3 block text-[3.5rem] leading-none sm:text-[5rem]`}>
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
        <h2 id="how-heading" class={h2}>
          {s.stepsHeading}
        </h2>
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
      </section>

      <section class="mt-24" aria-labelledby="admin-heading">
        <h2 id="admin-heading" class={h2}>
          {s.adminHeading}
        </h2>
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
        <h2 id="sees-heading" class={h2}>
          {s.seesHeading}
        </h2>
        <Facts rows={s.sees} />
        <SectionLink link={s.privacyLink} />
      </section>

      <section
        class="mt-20 rounded-3xl bg-foreground px-6 py-10 text-background sm:px-12 sm:py-14"
        aria-labelledby="add-heading"
      >
        <h2 id="add-heading" class={`${display} m-0 text-[2rem] leading-tight sm:text-[2.6rem]`}>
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

function AddToSlack({ inverted }: { inverted?: boolean }) {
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

export function SlackLogo({ class: cls = "size-5" }: { class?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" class={cls} viewBox="0 0 122.8 122.8">
      <path
        d="M25.8 77.6c0 7.1-5.8 12.9-12.9 12.9S0 84.7 0 77.6s5.8-12.9 12.9-12.9h12.9v12.9zm6.5 0c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9v32.3c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V77.6z"
        fill="#e01e5a"
      />
      <path
        d="M45.2 25.8c-7.1 0-12.9-5.8-12.9-12.9S38.1 0 45.2 0s12.9 5.8 12.9 12.9v12.9H45.2zm0 6.5c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H12.9C5.8 58.1 0 52.3 0 45.2s5.8-12.9 12.9-12.9h32.3z"
        fill="#36c5f0"
      />
      <path
        d="M97 45.2c0-7.1 5.8-12.9 12.9-12.9s12.9 5.8 12.9 12.9-5.8 12.9-12.9 12.9H97V45.2zm-6.5 0c0 7.1-5.8 12.9-12.9 12.9s-12.9-5.8-12.9-12.9V12.9C64.7 5.8 70.5 0 77.6 0s12.9 5.8 12.9 12.9v32.3z"
        fill="#2eb67d"
      />
      <path
        d="M77.6 97c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9-12.9-5.8-12.9-12.9V97h12.9zm0-6.5c-7.1 0-12.9-5.8-12.9-12.9s5.8-12.9 12.9-12.9h32.3c7.1 0 12.9 5.8 12.9 12.9s-5.8 12.9-12.9 12.9H77.6z"
        fill="#ecb22e"
      />
    </svg>
  );
}
