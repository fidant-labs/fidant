// No page code imports this: the page gets the list as __SLACK_TARGET_KEYS__.

/** The public halves of the keys that sign post targets, as 0032's Runbook step 2 prints them. */
export const SLACK_TARGET_KEYS: readonly string[] = ["Obsoo0fiTAJCRG3loQsoy6nNfTcAXidApY1TBK40WMw"];

/** The public half of the test key apps/e2e/src/stack/slack.ts signs with. */
export const E2E_TARGET_KEY = "EsazYa7MteXu6Nk29BKV0ISmTVz_C6hG32s3PSpcTsE"; // gitleaks:allow

/** The keys a build trusts: the test key joins the committed ones only with FIDANT_E2E_SLACK_KEY=1. */
export function trustedKeys(env: Readonly<Record<string, string | undefined>>): readonly string[] {
  return env.FIDANT_E2E_SLACK_KEY === "1"
    ? [...SLACK_TARGET_KEYS, E2E_TARGET_KEY]
    : SLACK_TARGET_KEYS;
}
