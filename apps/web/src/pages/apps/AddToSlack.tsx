// The "Add to Slack" button, shared by /apps/slack and /how/slack, apart from SlackPage.tsx so the
// /how pages don't load the whole Slack page.

import { SLACK_INSTALL_URL } from "@fidant/protocol";
import { cn } from "cn";
import { SlackLogo } from "#components/icons";
import { buttonVariants } from "#components/ui/button";
import { useI18n } from "../../i18n/I18n.tsx";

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
