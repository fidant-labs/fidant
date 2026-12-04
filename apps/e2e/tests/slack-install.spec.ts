import { readFile } from "node:fs/promises";
import { expect, test } from "../src/fixtures.ts";
import { stubInstallCode, stubInstallToken } from "../src/stack/slack.ts";

const addToSlack =
  "https://slack.com/oauth/v2/authorize?client_id=9600771733474.12749250429927&scope=commands&redirect_uri=https%3A%2F%2Fsto.signal.fidant.se%2Fslack%2Foauth";

test("/apps/slack adds the app through the server, which lands on a page that says whether it worked", async ({
  actor,
  leaks,
  baseURL,
  request,
}) => {
  leaks.watchText("token from the install stub", stubInstallToken);
  const secretFile = process.env.FIDANT_E2E_SLACK_CLIENT_SECRET_FILE ?? "";
  leaks.watchText("Slack's client secret", (await readFile(secretFile, "utf8")).trim());
  const { page } = await actor("installer");

  for (const [path, title, add] of [
    ["/apps/slack", "Stop leaving passwords in Slack.", "Add to Slack"],
    ["/sv/appar/slack", "Sluta lämna lösenord i Slack.", "Lägg till i Slack"],
  ] as const) {
    await page.goto(path);
    await expect(page.locator("main h1")).toHaveText(title);
    const links = page.getByRole("link", { name: add });
    await expect(links).toHaveCount(1);
    for (const link of await links.all()) {
      await expect(link).toHaveAttribute("href", addToSlack);
    }
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  }

  for (const [path, title] of [
    ["/apps/slack/installed", "Fidant was added to Slack"],
    ["/sv/appar/slack/installerad", "Fidant lades till i Slack"],
    ["/apps/slack/not-installed", "Fidant was not added to Slack"],
    ["/sv/appar/slack/inte-installerad", "Fidant lades inte till i Slack"],
  ] as const) {
    await page.goto(path);
    await expect(page.locator("main h1")).toHaveText(title);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
  }
  await page.getByRole("link", { name: "Försök igen" }).click();
  await expect(page).toHaveURL(`${baseURL}/sv/appar/slack`);

  await page.goto(`/slack/oauth?code=${stubInstallCode}&state=y`);
  await expect(page).toHaveURL(`${baseURL}/apps/slack/installed`);
  await expect(page.locator("main h1")).toHaveText("Fidant was added to Slack");

  for (const query of ["?error=access_denied&state=y", "?code=not-the-stub-code"]) {
    await page.goto(`/slack/oauth${query}`);
    await expect(page, query).toHaveURL(`${baseURL}/apps/slack/not-installed`);
    await expect(page.locator("main h1")).toHaveText("Fidant was not added to Slack");
  }

  for (const [path, location] of [
    ["/slack", "/apps/slack"],
    ["/slack/installed", "/apps/slack/installed"],
  ] as const) {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(301);
    expect(res.headers().location, path).toBe(location);
  }
});
