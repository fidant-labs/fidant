import { SLACK_INSTALL_URL } from "@fidant/protocol";
import { cn } from "cn";
import { SlackLogo } from "#components/icons";
import { buttonVariants } from "#components/ui/button";
import { useI18n } from "../i18n/I18n.tsx";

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
