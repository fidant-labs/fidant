// `FIDANT_E2E_GROUP=<name> pnpm e2e` runs only that group's specs, so CI can run the groups as
// parallel jobs. Unset, `pnpm e2e` runs every group. Each spec in tests/ but networks.spec.ts is in
// exactly one group, which src/groups.test.ts checks. Within a group the specs still run in
// file-name order, so src/spec-order.test.ts's rule holds for each group as for the whole run.
export const groups = {
  transfer: [
    "cli-floor.spec.ts",
    "cli-handoff.spec.ts",
    "cli-menu.spec.ts",
    "cli-receive.spec.ts",
    "cli-relay.spec.ts",
    "cli-send.spec.ts",
    "delivery.spec.ts",
    "interruptions.spec.ts",
    "large-files.spec.ts",
    "relay.spec.ts",
    "request.spec.ts",
    "send-speed.spec.ts",
    "server-restart.spec.ts",
    "takeover.spec.ts",
  ],
  trust: [
    "activity.spec.ts",
    "chat.spec.ts",
    "fingerprint.spec.ts",
    "hostile-path.spec.ts",
    "leaks.spec.ts",
    "safety-number.spec.ts",
    "secret.spec.ts",
    "version.spec.ts",
  ],
  pages: [
    "how.spec.ts",
    "loading.spec.ts",
    "menu.spec.ts",
    "pages.spec.ts",
    "sent-by-email.spec.ts",
    "slack-install.spec.ts",
    "slack-post.spec.ts",
    "slack.spec.ts",
    "smoke.spec.ts",
  ],
} satisfies Record<string, string[]>;

export type Group = keyof typeof groups;

/**
 * The specs that ci.yml's cli-compat job runs with each supported release of the CLI
 * (decisions 0076 and 0180). All are in the `transfer` group, which src/groups.test.ts checks.
 * tests/cli-floor.spec.ts is left out: it answers `/cli.json` itself and checks the
 * checkout's version.
 */
export const cliCompatSpecs = [
  "cli-send.spec.ts",
  "cli-handoff.spec.ts",
  "cli-relay.spec.ts",
  "cli-receive.spec.ts",
  "request.spec.ts",
] as const;

/**
 * The job's `--grep` over them, which Playwright matches, in any case, against each test's file
 * name and titles: every test of a `cli-*` spec, and request.spec.ts's describe with the CLI, not
 * its page-only tests.
 */
export const cliCompatGrep = "\\bCLI\\b";

/** The group `FIDANT_E2E_GROUP` names, or undefined when it is unset or empty. Throws on any other name. */
export const pickGroup = (name: string | undefined): Group | undefined => {
  if (!name) {
    return undefined;
  }
  if (!Object.hasOwn(groups, name)) {
    throw new Error(
      `FIDANT_E2E_GROUP takes one group, ${Object.keys(groups).join(", ")}, not "${name}". Unset, pnpm e2e runs every group.`,
    );
  }
  return name as Group;
};
