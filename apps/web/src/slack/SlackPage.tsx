// /apps/slack and the two pages the server sends a browser to after Slack's install (decision 0032).
// The text lives in i18n/site-en.ts and i18n/site-sv.ts under the route's name.

import { SLACK_INSTALL_URL } from "@fidant/protocol";
import { cn } from "cn";
import { buttonVariants } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";
import { Facts } from "../privacy/PrivacyPage.tsx";
import { Link, lede, Page, SectionLink } from "../ui.tsx";

const section = "mt-10";
const h2 = "mb-3 text-[1.25rem] font-bold";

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
      <AddToSlack />
      <p class={lede}>{s.lede}</p>
      <section class={section} aria-labelledby="commands-heading">
        <h2 class={h2} id="commands-heading">
          {s.commandsHeading}
        </h2>
        <ul class="list-disc pl-6 [&>li]:my-1.5">
          {s.commands.map(([command, what]) => (
            <li key={command}>
              <code class="font-mono font-semibold">{command}</code> {what}
            </li>
          ))}
        </ul>
        {s.commandsBody.map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </section>
      <section class={section} aria-labelledby="sees-heading">
        <h2 class={h2} id="sees-heading">
          {s.seesHeading}
        </h2>
        <Facts rows={s.sees} />
      </section>
      <section class={section} aria-labelledby="add-heading">
        <h2 class={h2} id="add-heading">
          {s.addHeading}
        </h2>
        <p>{s.unlisted}</p>
        <AddToSlack />
        <SectionLink link={s.privacyLink} />
      </section>
    </Page>
  );
}

function AddToSlack() {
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

function SlackLogo() {
  return (
    <svg aria-hidden="true" focusable="false" class="size-5" viewBox="0 0 122.8 122.8">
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
