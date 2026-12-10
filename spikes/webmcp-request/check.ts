// Checks the tools on the real request page, with no agent: node check.ts chrome|chromium|firefox.
// Prints one JSON object and exits 1 unless every check passed. It makes a real request link, which
// it holds only in memory: an error is reported by its name and line, because Playwright's messages
// can quote the page.

import {
  type Field,
  MAX_FIELDS,
  MAX_LABEL_LENGTH,
  parseTemplate,
  sameFields,
} from "../../packages/transfer/src/form.ts";
import { parseRequestLink } from "../../packages/transfer/src/request.ts";
import { BROWSERS, type BrowserName, openRequestPage, startServer } from "./page.ts";

const browser = BROWSERS.find((name) => name === process.argv[2]);
if (!browser) {
  console.error(`Usage: node spikes/webmcp-request/check.ts ${BROWSERS.join("|")}`);
  process.exit(2);
}

const TOOLS = ["add_choice_field", "add_file_field", "add_text_field", "create_request"];
const REQUEST_LINK = /\/s\/[\w-]{22}#[\w-]{87}/g;

const report: Record<string, unknown> = { browser };
const checks: Record<string, boolean> = {};

/** Whether a tool said why it did nothing. */
const isRefusal = ({ error }: Record<string, unknown>) => typeof error === "string" && error !== "";

async function withoutFlag(browser: BrowserName, url: string) {
  const { context, page, errors } = await openRequestPage(browser, url, false);
  try {
    report.version = context.browser()?.version();
    report.modelContextWithoutFlag = await page.evaluate(
      () => "modelContext" in document || "modelContext" in navigator,
    );
    await page.getByRole("button", { name: "Add a text field" }).click();
    checks.withoutFlagNoToolsAndPageWorks =
      !report.modelContextWithoutFlag &&
      errors.length === 0 &&
      (await page.getByLabel("Label", { exact: true }).count()) === 1;
  } finally {
    await context.close();
  }
}

async function withFlag(browser: BrowserName, url: string) {
  const { context, page, debugUrl, errors } = await openRequestPage(browser, url, true);
  page.setDefaultTimeout(10_000);
  try {
    report.modelContextWithFlag = await page.evaluate(() =>
      "modelContext" in document
        ? "document"
        : "modelContext" in navigator
          ? "navigator"
          : "nowhere",
    );
    report.debugPortAnswers = debugUrl && (await fetch(`${debugUrl}/json/version`)).ok;

    const listed = await page.webmcp.tools();
    checks.exactlyTheFourTools =
      listed
        .map((tool) => tool.name)
        .sort()
        .join() === TOOLS.join();

    const outputs: string[] = [];
    const call = async (name: string, input: object) => {
      const output = (await page.webmcp.callTool(name, input)) as Record<string, unknown>;
      outputs.push(JSON.stringify(output));
      return output;
    };
    /** The form as the page's own Copy template link gives it, or undefined while that is off. */
    const template = async () => {
      const copy = page.getByRole("button", { name: /^(Copy template link|Copied)$/ });
      if (await copy.isDisabled()) {
        return undefined;
      }
      await copy.click();
      const copied = await page.evaluate(() => String(Reflect.get(window, "copied")));
      const read = parseTemplate(new URL(copied).hash);
      return read === "invalid" ? undefined : read;
    };
    const formIs = async (fields: Field[], group: boolean) => {
      // Not getByLabel: reading with it, then taking a page snapshot, crashes Firefox 159's tab, with
      // WebMCP on or off.
      const shown = await page
        .locator('fieldset input[id*="-label-"]')
        .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
      const read = await template();
      return (
        shown.join("\n") === fields.map((field) => field.label).join("\n") &&
        !!read &&
        sameFields(read.fields, fields) &&
        read.group === group
      );
    };
    const requestLinks = async () => (await page.content()).match(REQUEST_LINK)?.length ?? 0;

    const fields: Field[] = [
      { kind: "file", label: "Signed contract" },
      { kind: "text", label: "Allergies" },
      { kind: "choice", label: "Dish", multi: false, options: ["Crêpe, 95 kr", "Rå lax, 120 kr"] },
      { kind: "choice", label: "Extras", multi: true, options: ["Bread", "Salad", "Coffee"] },
    ];
    const { label: dish, options } = fields[2] as Field & { kind: "choice" };
    const extras = fields[3] as Field & { kind: "choice" };
    // Sent at once, or while the others are still at work, as an agent may: the tools take them in turn.
    const added = await Promise.all([
      call("add_file_field", { label: "Signed contract" }),
      call("add_text_field", { label: "Allergies" }),
      call("add_choice_field", { label: dish, options }),
      page
        .waitForTimeout(120)
        .then(() =>
          call("add_choice_field", { label: extras.label, options: extras.options, several: true }),
        ),
    ]);
    checks.toolsFillTheForm =
      added.every((output) => !("error" in output)) && (await formIs(fields, false));

    const refused = async (name: string, input: object) =>
      isRefusal(await call(name, input)) && (await formIs(fields, false));
    checks.refusesUnsafeLabel = await refused("add_text_field", { label: "Three   spaces" });
    checks.refusesLongLabel = await refused("add_text_field", {
      label: "x".repeat(MAX_LABEL_LENGTH + 1),
    });
    checks.refusesSameOptions = await refused("add_choice_field", {
      label: "Drink",
      options: ["Tea", "Water", "Tea"],
    });
    while (fields.length < MAX_FIELDS) {
      const label = `Question ${fields.length + 1}`;
      await call("add_text_field", { label });
      fields.push({ kind: "text", label });
    }
    checks.takesTheMostFields = await formIs(fields, false);
    checks.refusesOneFieldMore = await refused("add_text_field", { label: "One more" });

    const ready = await call("create_request", { group: true });
    const addLink = page.getByRole("button", { name: "Add link" });
    checks.createRequestLeavesAddLinkToTheUser =
      !("error" in ready) &&
      (await addLink.isEnabled()) &&
      (await addLink.evaluate((button) => button === document.activeElement)) &&
      (await page.getByRole("status", { name: /^Request link for/ }).count()) === 0 &&
      (await requestLinks()) === 0;
    checks.createRequestPicksTheGroup = await formIs(fields, true);

    await addLink.click();
    const shown = page.getByRole("status", { name: /^Request link for/ });
    await shown.filter({ hasText: "#" }).waitFor();
    checks.addLinkMakesOneLink = (await requestLinks()) === 1;
    const link = parseRequestLink((await shown.textContent()) ?? "");
    if (!link) {
      throw new Error("The page shows no request link");
    }

    const late = [
      await call("add_file_field", { label: "Late" }),
      await call("add_text_field", { label: "Late" }),
      await call("add_choice_field", { label: "Late", options: ["Yes", "No"] }),
      await call("create_request", { group: false }),
    ];
    checks.everyToolRefusesOnceLinked = late.every(isRefusal) && (await requestLinks()) === 1;
    const said = [...outputs, JSON.stringify(await page.webmcp.tools())].join("\n");
    checks.noToolSaysTheLink = ![link.url, link.linkId, link.publicKey].some((part) =>
      said.includes(part),
    );
    report.toolCalls = outputs.length;
    // Not a check: what an agent that reads the page gets, whatever the tools say.
    report.pageSnapshotHoldsTheFragment = (
      await page.locator("body").ariaSnapshot({ mode: "ai" })
    ).includes(link.publicKey);
    checks.noPageErrors = errors.length === 0;
  } finally {
    await context.close();
  }
}

const server = await startServer();
try {
  await withoutFlag(browser, server.url);
  await withFlag(browser, server.url);
} catch (error) {
  const { name, stack } = error as Error;
  report.stoppedBy = { name, at: /(?:check|page)\.ts:\d+/.exec(stack ?? "")?.[0] };
} finally {
  await server.stop();
}
const passed = !("stoppedBy" in report) && Object.values(checks).every(Boolean);
console.log(JSON.stringify({ ...report, checks, passed }, null, 2));
process.exitCode = passed ? 0 : 1;
