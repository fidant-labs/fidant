import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HANDOFF_DROP,
  HANDOFF_FILE,
  HANDOFF_HOLD,
  HANDOFF_MAX_RANGE,
  HANDOFF_PAGE,
  HANDOFF_PAGE_SV,
  HANDOFF_SESSION,
  HANDOFF_SIZE_HEADER,
  HANDOFF_TOKEN_PATTERN,
  parseHandoffContentRange,
  parseHandoffFragment,
} from "@fidant/protocol";
import type { Page, Route } from "@playwright/test";
import { startHandoff } from "../src/cli.ts";
import {
  canaryFile,
  choose,
  continueToLinks,
  delivered,
  expect,
  type Leaks,
  makeName,
  type Observed,
  openSendPage,
} from "../src/fixtures.ts";
import { base32Token, type SeededRandom } from "../src/leaks/canary.ts";
import { leakFailed } from "../src/leaks/report.ts";
import { addRecipient, closing, download, sha256Hex, test } from "../src/transfer.ts";

// The CLI (`fidant browser <file>`, apps/cli) serves one file on 127.0.0.1 and opens the
// send page with `#local=<port>.<token>`, and the page trades the token for a session token, opens
// GET /hold with that, asks the person whether to take the file (0099), and reads it range by range
// while it holds it (decisions 0040, 0042 and 0085). When the person picks or asks for another file
// first, the page tells the CLI with GET /drop (0052). Here the CLI runs with --no-open, and the
// test opens the address it prints in a recorded sender.

/** The page's question about the handed file, which a screen reader hears and the page shows. */
const question = (page: Page, title = "Take this file from the CLI?") =>
  page.getByRole("region", { name: title });

/** The CLI's exit, or a failure when it hasn't exited within `ms` (0085: within 5 s). */
async function exitWithin(exited: Promise<{ code: number | null; output: string }>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the CLI did not exit within ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([exited, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Starts CLIs that hand over a file of their own each, and stops them all. */
async function handoffs(
  origin: string,
  leaks: Leaks,
  canary: SeededRandom,
  loopback: (origin: string) => void,
) {
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const clis: Awaited<ReturnType<typeof startHandoff>>[] = [];
  const run = async (label: string) => {
    const file = leaks.watch(canaryFile(canary.fork(label), { size: 100_001 }));
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const cli = await startHandoff(origin, path);
    clis.push(cli);
    const { port, token = "" } = parseHandoffFragment(new URL(cli.address).hash) ?? {};
    loopback(`http://127.0.0.1:${port}`);
    return { ...cli, file, port, token };
  };
  const stop = async () => {
    for (const cli of clis) {
      cli.child.kill();
    }
    await rm(dir, { recursive: true, force: true });
  };
  return { run, stop };
}

const handedLine = "Handed the file to the page that asked for it.";
const letGoLine = "The send page let go of the file; stopped.";

/**
 * Checks that the address's token went only to the CLI, in the one trade's Authorization
 * header, and the session token only to the CLI, in the one hold, every range request and,
 * when `dropped`, in the one drop request instead of any range (0052, 0085), and returns the
 * requests to the CLI.
 */
async function checkTokenScope(
  observed: (name: string) => Observed,
  port: number | undefined,
  token: string,
  dropped: boolean,
  actors = ["sender", "recipient"],
) {
  const local = `http://127.0.0.1:${port}/`;
  const all = async () =>
    (await Promise.all(actors.map((actor) => observed(actor).records()))).flatMap((records, i) =>
      records.map((record) => ({ actor: actors[i], record })),
    );
  // The token goes only to the CLI: in the trade's Authorization header, never elsewhere.
  for (const { actor, record } of await all()) {
    if (!record.url.startsWith(local)) {
      expect(
        JSON.stringify(record),
        leakFailed(`a token in ${actor} ${record.type} ${record.url}`),
      ).not.toContain(token);
    }
  }
  // The page trades the address's token once, opens one hold with the session token and reads
  // the file with it, unless the person picked or asked for another file first.
  const asked = (await observed("sender").records()).flatMap((record) =>
    record.type === "request" && record.url.startsWith(local) ? [record] : [],
  );
  const calls = asked.map((record) => `${record.method} ${new URL(record.url).pathname}`);
  expect(calls.filter((call) => call === `GET ${HANDOFF_SESSION}`)).toHaveLength(1);
  expect(calls.filter((call) => call === `GET ${HANDOFF_HOLD}`)).toHaveLength(1);
  if (dropped) {
    expect(calls).not.toContain(`GET ${HANDOFF_FILE}`);
  } else {
    expect(calls).toContain(`GET ${HANDOFF_FILE}`);
  }
  // The page tells the CLI it moved on only when the person picked or asked for another file first.
  expect(calls.filter((call) => call === `GET ${HANDOFF_DROP}`)).toHaveLength(dropped ? 1 : 0);
  for (const record of asked) {
    const auth = record.headers.authorization ?? "";
    const pathname = new URL(record.url).pathname;
    if (record.method !== "OPTIONS") {
      expect(
        auth === `Bearer ${token}`,
        leakFailed(`the address's token is not in the trade alone: ${record.method} ${pathname}`),
      ).toBe(pathname === HANDOFF_SESSION);
    }
    expect(record.headers.referer, leakFailed("a referer to the CLI")).toBeFalsy();
    expect(record.headers.cookie, leakFailed("a cookie to the CLI")).toBeFalsy();
  }
  // The session token, too, goes only to the CLI.
  const hold = asked.find(
    (record) => record.method === "GET" && new URL(record.url).pathname === HANDOFF_HOLD,
  );
  const session = hold?.headers.authorization?.replace(/^Bearer /, "") ?? "";
  expect(session).toMatch(HANDOFF_TOKEN_PATTERN);
  expect(session, leakFailed("the address's token as the session token")).not.toBe(token);
  // Every other request to the CLI, each range and the drop, carries that same session
  // token, and none has a body the scan could miss.
  for (const record of asked) {
    const pathname = new URL(record.url).pathname;
    if (record.method !== "OPTIONS" && pathname !== HANDOFF_SESSION) {
      expect(
        record.headers.authorization,
        leakFailed(`not the session token in ${record.method} ${pathname}`),
      ).toBe(`Bearer ${session}`);
      expect(record, leakFailed("a body the scan missed")).not.toHaveProperty("bodyMissing");
    }
  }
  for (const { actor, record } of await all()) {
    if (!record.url.startsWith(local)) {
      expect(
        JSON.stringify(record),
        leakFailed(`a token in ${actor} ${record.type} ${record.url}`),
      ).not.toContain(session);
    }
  }
  return { asked };
}

/**
 * Checks that every range request to the CLI asks for exactly one range of at most
 * `HANDOFF_MAX_RANGE` bytes inside a file of `size` bytes, and returns the ranges asked for.
 */
function checkRanges(asked: Awaited<ReturnType<typeof checkTokenScope>>["asked"], size: number) {
  const ranges: string[] = [];
  for (const record of asked) {
    if (record.method !== "GET" || new URL(record.url).pathname !== HANDOFF_FILE) {
      continue;
    }
    const header = record.headers.range ?? "";
    const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(header) ?? [];
    expect(a, `the range ${header}`).toBeDefined();
    const start = Number(a);
    const end = Number(b);
    expect(start).toBeLessThanOrEqual(end);
    expect(end).toBeLessThan(size);
    expect(end - start + 1).toBeLessThanOrEqual(HANDOFF_MAX_RANGE);
    ranges.push(`${start}-${end}`);
  }
  return ranges;
}

/** The sender's recorded responses from the CLI. */
async function localAnswers(observed: (name: string) => Observed, port: number | undefined) {
  return (await observed("sender").records()).flatMap((record) =>
    record.type === "response" && record.url.startsWith(`http://127.0.0.1:${port}/`)
      ? [record]
      : [],
  );
}

test("the CLI hands a file to the send page, which sends it", async ({
  demo,
  leaks,
  canary,
  baseURL,
  loopback,
  observed,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit blocks the fetch; the WebKit test covers it (0048)");
  // The CLI names the file by its name on disk and gives it no type.
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 300_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const path = join(dir, file.name);
  await writeFile(path, file.bytes);
  const origin = new URL(baseURL ?? "").origin;
  const cli = await startHandoff(origin, path);
  try {
    const handoff = new URL(cli.address);
    expect(handoff.origin).toBe(origin);
    expect(handoff.pathname).toBe(HANDOFF_PAGE);
    const { port, token } = parseHandoffFragment(handoff.hash) ?? {};
    expect(token, "the handoff token").toBeTruthy();
    loopback(`http://127.0.0.1:${port}`);

    const sender = await demo.open("sender");
    // Tall enough that Continue is on screen, so it takes focus.
    await sender.setViewportSize({ width: 1280, height: 1000 });
    await sender.goto(cli.address);
    // The page takes the token out of the address at once.
    await expect(sender).toHaveURL(`${origin}${HANDOFF_PAGE}`);
    // The page asks before it takes the file (0099).
    const asking = question(sender);
    await expect(asking.getByRole("status")).toContainText(file.name);
    await expect(asking.getByRole("status")).toContainText("300 KB");
    await expect(asking.getByRole("heading")).toBeFocused();
    await expect(sender.locator("#continue")).toBeDisabled();
    await expect(sender.getByRole("status").filter({ hasText: "File chosen:" })).toHaveCount(0);
    await asking.getByRole("button", { name: "Take the file" }).click();
    await expect(asking).toHaveCount(0);
    await expect(sender.getByRole("status").filter({ hasText: "File chosen:" })).toHaveText(
      `File chosen: ${file.name}, 300 KB`,
    );
    await expect(sender.locator("#continue")).toBeFocused();
    // The page holds the file: the CLI says so at once and keeps serving it.
    await expect.poll(cli.output).toContain(handedLine);
    await continueToLinks(sender);

    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    const bytes = await download(recipient, file);
    expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));
    await expect(delivered(sender, name)).toBeVisible();

    // The CLI runs as long as the page holds the file, and stops once the page lets go.
    expect(cli.child.exitCode, cli.output()).toBeNull();
    expect(cli.output()).not.toContain(letGoLine);
    const closing = sender.close();
    const ended = await exitWithin(cli.exited, 5_000);
    await closing;
    expect(ended.code, ended.output).toBe(0);
    expect(ended.output.indexOf(handedLine), ended.output).toBeGreaterThanOrEqual(0);
    expect(ended.output.indexOf(letGoLine), ended.output).toBeGreaterThan(
      ended.output.indexOf(handedLine),
    );

    const { asked } = await checkTokenScope(observed, port, token ?? "", false);
    const ranges = checkRanges(asked, file.size);
    // The CLI's answers, the session token, the hold with the file's name and size, and a
    // 206 for each range, are the ones the scan skips.
    const answers = await localAnswers(observed, port);
    const answered = (path: string) =>
      answers.filter((answer) => new URL(answer.url).pathname === path);
    expect(answers).toHaveLength(2 + ranges.length);
    expect(answered(HANDOFF_SESSION)).toEqual([
      expect.objectContaining({ status: 200, local: true }),
    ]);
    expect(answered(HANDOFF_HOLD)).toEqual([expect.objectContaining({ status: 200, local: true })]);
    expect(answered(HANDOFF_HOLD)[0]?.headers[HANDOFF_SIZE_HEADER]).toBe(String(file.size));
    const served: string[] = [];
    for (const answer of answered(HANDOFF_FILE)) {
      expect(answer).toEqual(expect.objectContaining({ status: 206, local: true }));
      const range = parseHandoffContentRange(answer.headers["content-range"] ?? "");
      expect(range?.size).toBe(file.size);
      served.push(`${range?.start}-${range?.end}`);
    }
    // Each range asked for is the one answered.
    expect(served.toSorted()).toEqual(ranges.toSorted());
  } finally {
    cli.child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});

test("in WebKit the send page says Safari can't take the file, and the CLI keeps it", async ({
  actor,
  baseURL,
  loopback,
  observed,
  browserName,
}) => {
  test.skip(browserName !== "webkit", "only WebKit blocks http://127.0.0.1 as mixed content");
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const path = join(dir, "report.txt");
  await writeFile(path, "not handed");
  const origin = new URL(baseURL ?? "").origin;
  const cli = await startHandoff(origin, path);
  try {
    const [, port, token] = /#local=(\d+)\.(\S+)$/.exec(cli.address) ?? [];
    loopback(`http://127.0.0.1:${port}`);
    const { page } = await actor("sender");
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(cli.address);
    await expect(page).toHaveURL(`${origin}/send/file`);
    await expect(page.locator("#file-error")).toHaveText(
      "Safari can't take a file from the CLI. Stop the CLI, then choose the file here, or run fidant send <file> to send it from the terminal.",
    );
    // WebKit reports the blocked fetch as a console error, which its Playwright driver makes a page error.
    expect(
      pageErrors.filter(
        (error) => !error.endsWith(`127.0.0.1:${port}/session due to access control checks.`),
      ),
    ).toEqual([]);
    // The token goes nowhere but the CLI, also when WebKit blocks the fetch.
    for (const record of await observed("sender").records()) {
      if (!record.url.startsWith(`http://127.0.0.1:${port}/`)) {
        expect(
          JSON.stringify(record),
          leakFailed(`the token in ${record.type} ${record.url}`),
        ).not.toContain(token);
      }
    }
    // No page traded the token (a CORS preflight would not count), so it still trades, once.
    const trade = await fetch(`http://127.0.0.1:${port}/session`, {
      headers: { authorization: `Bearer ${token}`, origin },
    });
    expect(trade.status).toBe(200);
  } finally {
    cli.child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});

test("when the browser blocks the page from 127.0.0.1, the page says how to allow it", async ({
  actor,
  baseURL,
  loopback,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit gets the Safari message instead");
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const path = join(dir, "report.txt");
  await writeFile(path, "not handed");
  const origin = new URL(baseURL ?? "").origin;
  const cli = await startHandoff(origin, path);
  try {
    const [, port] = /#local=(\d+)\./.exec(cli.address) ?? [];
    loopback(`http://127.0.0.1:${port}`);
    const { page } = await actor("sender");
    // A Block in Chrome or Firefox fails the page's fetch with no answer, as an aborted request
    // does. It waits until the waiting note was seen, as the browser's question would.
    let answer = () => {};
    const asked = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route(`http://127.0.0.1:${port}/**`, async (route) => {
      await asked;
      await route.abort("accessdenied");
    });
    await page.goto(cli.address);
    await expect(page.getByRole("status").filter({ hasText: "from the CLI" })).toHaveText(
      "Getting the file from the CLI… Your browser may first ask whether this site may access other apps and services on this device. Choose Allow, or the file can't arrive.",
    );
    answer();
    await expect(page.locator("#file-error")).toContainText(
      "In Chrome, click the icon to the left of the address and set Local network access to Allow.",
    );
    await expect(page.getByRole("status").filter({ hasText: "from the CLI" })).toHaveCount(0);
  } finally {
    cli.child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a file the person picks while the handoff is under way stays chosen", async ({
  demo,
  leaks,
  canary,
  baseURL,
  loopback,
  observed,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit blocks the fetch (0048)");
  const handed = leaks.watch(canaryFile(canary.fork("handed"), { size: 200_001 }));
  const picked = leaks.watch(canaryFile(canary.fork("picked"), { size: 100_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const path = join(dir, handed.name);
  await writeFile(path, handed.bytes);
  const origin = new URL(baseURL ?? "").origin;
  const cli = await startHandoff(origin, path);
  try {
    const { port, token } = parseHandoffFragment(new URL(cli.address).hash) ?? {};
    expect(token, "the handoff token").toBeTruthy();
    loopback(`http://127.0.0.1:${port}`);

    const sender = await demo.open("sender");
    // Holds the page's hold request back until the person has picked a file of their own, so the
    // page never takes the handed file. The trade and any preflight go on to the recorder's route.
    let held: (route: Route) => void = () => {};
    const holding = new Promise<Route>((resolve) => {
      held = resolve;
    });
    await sender.route(`http://127.0.0.1:${port}${HANDOFF_HOLD}`, (route) =>
      route.request().method() === "GET" ? held(route) : route.fallback(),
    );
    await sender.goto(cli.address);
    const route = await holding;

    await sender.getByLabel("Add file").setInputFiles({
      name: picked.name,
      mimeType: picked.mime,
      buffer: picked.bytes,
    });
    const status = sender.getByRole("status").filter({ hasText: "File chosen:" });
    await expect(status).toHaveText(`File chosen: ${picked.name}, 100 KB`);

    // The page told the CLI, which stopped while the hold was still held back.
    const ended = await cli.exited;
    expect(ended.code, ended.output).toBe(1);
    expect(ended.output).toContain("fidant: the send page moved on without the file; stopped.");
    // The held request never reached the CLI, so it warns of no theft (decision 0078).
    expect(ended.output).not.toContain("may have taken part");

    // The page dropped the handoff when the person picked, so the request may already be gone.
    try {
      await route.fallback();
    } catch {
      // Already aborted: nothing to release.
    }
    await route
      .request()
      .response()
      .catch(() => null);
    await expect(status).toHaveText(`File chosen: ${picked.name}, 100 KB`);
    await expect(sender.getByText(handed.name)).toHaveCount(0);

    // The picked file is the one that goes.
    await continueToLinks(sender);
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    const bytes = await download(recipient, picked);
    expect(sha256Hex(bytes)).toBe(sha256Hex(picked.bytes));
    await expect(delivered(sender, name)).toBeVisible();
    await expect(sender.getByText(handed.name)).toHaveCount(0);

    await checkTokenScope(observed, port, token ?? "", true);
    // The CLI answered the trade and the drop; the page never opened a hold or read a range.
    const answers = await localAnswers(observed, port);
    const paths = answers.map((answer) => new URL(answer.url).pathname);
    expect(paths).not.toContain(HANDOFF_HOLD);
    expect(paths).not.toContain(HANDOFF_FILE);
    expect(paths.filter((path) => path === HANDOFF_DROP)).toHaveLength(1);
    for (const answer of answers) {
      const drop = new URL(answer.url).pathname === HANDOFF_DROP;
      expect(answer).toEqual(expect.objectContaining({ status: drop ? 204 : 200, local: true }));
    }
  } finally {
    cli.child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a question left open never takes focus from typing, and goes when the CLI stops", async ({
  actor,
  leaks,
  canary,
  baseURL,
  loopback,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit blocks the fetch (0048)");
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 100_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const path = join(dir, file.name);
  await writeFile(path, file.bytes);
  const origin = new URL(baseURL ?? "").origin;
  const cli = await startHandoff(origin, path);
  try {
    const { port } = parseHandoffFragment(new URL(cli.address).hash) ?? {};
    loopback(`http://127.0.0.1:${port}`);
    const { page } = await actor("sender");
    // Holds the page's hold request back until the person types, so the question comes after that.
    let held: (route: Route) => void = () => {};
    const holding = new Promise<Route>((resolve) => {
      held = resolve;
    });
    await page.route(`http://127.0.0.1:${port}${HANDOFF_HOLD}`, (route) =>
      route.request().method() === "GET" ? held(route) : route.fallback(),
    );
    await page.goto(cli.address);
    const route = await holding;
    const from = page.getByLabel("Your name");
    await from.fill(makeName(leaks, canary, "Anna"));
    await route.fallback();
    await expect(question(page)).toBeVisible();

    cli.child.kill("SIGINT");
    await expect(page.locator("#file-error")).toHaveText(
      "The CLI stopped, so the file it handed over can't be sent any more. Run the CLI again, or choose the file here.",
    );
    await expect(question(page)).toHaveCount(0);
    await expect(page.locator("#continue")).toBeDisabled();
    // Checked last: had the question taken focus, it would have lost it when it went.
    await expect(from).toBeFocused();
  } finally {
    cli.child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a second address opened in the same tab is asked about, unless the page has something to send", async ({
  demo,
  leaks,
  canary,
  baseURL,
  loopback,
  observed,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit blocks the fetch (0048)");
  const origin = new URL(baseURL ?? "").origin;
  const { run, stop } = await handoffs(origin, leaks, canary, loopback);
  try {
    const first = await run("first");
    const sender = await demo.open("sender");
    await openSendPage(sender, first.address);
    await expect(question(sender).getByRole("status")).toContainText(first.file.name);
    await sender.getByLabel("Your name").fill(makeName(leaks, canary, "Erik"));

    // Nothing is chosen, so the page moves on to the second file, without loading again.
    const second = await run("second");
    await sender.goto(second.address);
    await expect(sender).toHaveURL(`${origin}${HANDOFF_PAGE}`);
    await expect(question(sender).getByRole("status")).toContainText(second.file.name);
    await expect(question(sender)).toHaveCount(1);
    await expect(sender.getByLabel("Your name")).not.toHaveValue("");
    await expect(sender.getByLabel("Your name")).toBeFocused();
    const ended = await exitWithin(first.exited, 5_000);
    expect(ended.output).toContain("fidant: the send page moved on without the file; stopped.");
    await question(sender).getByRole("button", { name: "Take the file" }).click();
    // The same address again changes nothing: the transfer below still gets the file from its CLI.
    await sender.goto(second.address);
    await expect(sender).toHaveURL(`${origin}${HANDOFF_PAGE}`);
    await continueToLinks(sender);
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name);

    // The page keeps the file and the link, and leaves the third CLI alone.
    const third = await run("third");
    await sender.goto(third.address);
    await expect(sender).toHaveURL(`${origin}${HANDOFF_PAGE}`);
    const error = sender.locator("#file-error");
    await expect(error).toHaveText(
      "This page keeps what you've already added, so open the CLI's address in a new tab to send that file.",
    );
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(question(sender)).toHaveCount(0);
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    expect(sha256Hex(await download(recipient, second.file))).toBe(sha256Hex(second.file.bytes));
    await expect(delivered(sender, name)).toBeVisible();
    for (const record of await observed("sender").records()) {
      expect(JSON.stringify(record), leakFailed("the unused token")).not.toContain(third.token);
    }

    // As the page says, the address still works in a new tab.
    const tab = await sender.context().newPage();
    await openSendPage(tab, third.address);
    await expect(question(tab).getByRole("status")).toContainText(third.file.name);
  } finally {
    await stop();
  }
});

test("a second address outlives the first one's late answer, a swapped question waits half a second, and a typed secret is kept", async ({
  demo,
  leaks,
  canary,
  baseURL,
  loopback,
  observed,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit blocks the fetch (0048)");
  const origin = new URL(baseURL ?? "").origin;
  const { run, stop } = await handoffs(origin, leaks, canary, loopback);
  try {
    const first = await run("first");
    const sender = await demo.open("sender");
    await sender.clock.install();
    let hold: (route: Route) => void = () => {};
    const holding = new Promise<Route>((resolve) => {
      hold = resolve;
    });
    await sender.route(`http://127.0.0.1:${first.port}${HANDOFF_SESSION}`, (route) =>
      route.request().method() === "GET" ? hold(route) : route.fallback(),
    );
    await openSendPage(sender, first.address);
    const trade = await holding;
    await sender.clock.pauseAt((await sender.evaluate(() => Date.now())) + 1_000);

    // The page's first question can be answered at once, with its clock standing still.
    const take = question(sender).getByRole("button", { name: "Take the file" });
    const second = await run("second");
    await sender.goto(second.address);
    await expect(question(sender).getByRole("status")).toContainText(second.file.name);
    await expect(take).toBeEnabled();
    // The first CLI answers only now: it is told, and the question about the second file stays.
    await trade.fallback();
    const ended = await exitWithin(first.exited, 5_000);
    expect(ended.output).toContain("fidant: the send page moved on without the file; stopped.");
    await expect(question(sender).getByRole("status")).toContainText(second.file.name);

    // A press meant for the question before must not take this file.
    const third = await run("third");
    await sender.goto(third.address);
    await expect(question(sender).getByRole("status")).toContainText(third.file.name);
    await expect(take).toBeDisabled();
    await sender.clock.runFor(400);
    await expect(take).toBeDisabled();
    await sender.clock.runFor(200);
    await expect(take).toBeEnabled();
    await question(sender).getByRole("button", { name: "Choose another file" }).click();
    await sender.clock.resume();

    const secret = base32Token(canary.fork("secret"), 40);
    leaks.watchContent("secret", secret);
    await sender.getByRole("button", { name: "Add secret" }).click();
    await sender.getByLabel("Your secret").fill(secret);
    const fourth = await run("fourth");
    await sender.goto(fourth.address);
    await expect(sender).toHaveURL(`${origin}${HANDOFF_PAGE}`);
    await expect(sender.locator("#file-error")).toContainText(
      "open the CLI's address in a new tab",
    );
    await expect(question(sender)).toHaveCount(0);
    await expect(sender.getByLabel("Your secret")).toHaveValue(secret);
    for (const record of await observed("sender").records()) {
      expect(JSON.stringify(record), leakFailed("the unused token")).not.toContain(fourth.token);
    }
  } finally {
    await stop();
  }
});

test("once the CLI stops, the page stops hosting the handed file's links", async ({
  demo,
  leaks,
  canary,
  baseURL,
  loopback,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit blocks the fetch (0048)");
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 100_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  const path = join(dir, file.name);
  await writeFile(path, file.bytes);
  const origin = new URL(baseURL ?? "").origin;
  const cli = await startHandoff(origin, path);
  try {
    const { port } = parseHandoffFragment(new URL(cli.address).hash) ?? {};
    loopback(`http://127.0.0.1:${port}`);
    const sender = await demo.open("sender");
    await sender.setViewportSize({ width: 390, height: 500 });
    await openSendPage(sender, cli.address);
    const take = question(sender).getByRole("button", { name: "Take the file" });
    // Its lower half behind the bottom bar, which then covers Continue: focus goes to Add file.
    await take.evaluate((el) =>
      scrollBy(0, el.getBoundingClientRect().bottom - (innerHeight - 62)),
    );
    // By the mouse, since take.click() may scroll first.
    const box = await take.boundingBox();
    await sender.mouse.click((box?.x ?? 0) + 20, (box?.y ?? 0) + 10);
    await expect(sender.locator("#file")).toBeFocused();
    await expect.poll(cli.output).toContain(handedLine);
    await continueToLinks(sender);
    const name = makeName(leaks, canary, "Anna");
    const link = await addRecipient(leaks, sender, name);

    // The CLI stops while the page holds the file and before anyone has opened the link.
    cli.child.kill("SIGINT");
    await exitWithin(cli.exited, 5_000);
    await expect(sender.locator("#file-error")).toHaveText(
      "The CLI stopped, so the file it handed over can't be sent any more, and links that haven't got it no longer work. Run the CLI again, or remove everyone and choose the file here.",
    );
    await expect(
      sender.getByText("What you chose can't be sent any more, so this link no longer works."),
    ).toBeVisible();
    await expect(sender.getByRole("button", { name: "Add recipient", exact: true })).toBeDisabled();

    // The page no longer hosts the link, so the server knows no sender for it.
    const recipient = await demo.open("recipient");
    await recipient.goto(link);
    await expect(recipient.getByRole("heading", { name: "This link isn't active" })).toBeVisible();
  } finally {
    cli.child.kill();
    await rm(dir, { recursive: true, force: true });
  }
});

test.describe("in a Swedish browser", () => {
  test.use({ locale: "sv-SE" });

  test("the page's script sends the address on to the Swedish page, which asks before it takes the file", async ({
    demo,
    leaks,
    canary,
    baseURL,
    loopback,
    observed,
    browserName,
  }) => {
    test.skip(browserName === "webkit", "WebKit blocks the fetch (0048)");
    const file = leaks.watch(canaryFile(canary.fork("file"), { size: 100_001 }));
    const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    const origin = new URL(baseURL ?? "").origin;
    const cli = await startHandoff(origin, path);
    try {
      const { port, token } = parseHandoffFragment(new URL(cli.address).hash) ?? {};
      expect(token, "the handoff token").toBeTruthy();
      loopback(`http://127.0.0.1:${port}`);

      const sender = await demo.open("sender");
      await sender.goto(cli.address);
      // prepaint.js moves the address, fragment and all, to the Swedish page, a full load whose
      // answer must still let the page reach the CLI.
      await expect(sender).toHaveURL(`${origin}${HANDOFF_PAGE_SV}`);
      const asking = question(sender, "Ta emot den här filen från CLI:t?");
      await expect(asking.getByRole("status")).toContainText(file.name);
      await expect(asking.getByRole("status")).toContainText("100 KB");
      await asking.getByRole("button", { name: "Välj en annan fil" }).click();
      await expect(asking).toHaveCount(0);
      await expect(sender.locator("#file")).toBeFocused();
      // The page told the CLI, which had already handed the file over.
      const ended = await exitWithin(cli.exited, 5_000);
      expect(ended.code, ended.output).toBe(1);
      expect(ended.output).toContain(
        "fidant: the send page moved on without the file; stopped. The file had started to go out",
      );
      // The demo's checks need a signaling frame each way, which a page closed too soon never sends.
      const framed = async () => {
        const types = new Set((await observed("sender").records()).map((record) => record.type));
        return types.has("frame-sent") && types.has("frame-received");
      };
      await expect.poll(framed, "the page's signaling frames").toBe(true);
      // No range was read. The page reads a file it takes at once, for its checksum, so a file taken
      // before the person answered would show here.
      await checkTokenScope(observed, port, token ?? "", true, ["sender"]);
    } finally {
      cli.child.kill();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("the CLI's address asks before it drops a typed secret, which nothing else on the page does", async ({
    demo,
    leaks,
    canary,
    baseURL,
    loopback,
    observed,
  }) => {
    const origin = new URL(baseURL ?? "").origin;
    const { run, stop } = await handoffs(origin, leaks, canary, loopback);
    try {
      const cli = await run("file");
      const sender = await demo.open("sender");
      await openSendPage(sender, HANDOFF_PAGE_SV);
      const questions: string[] = [];
      sender.on("dialog", (dialog) => {
        questions.push(dialog.type());
        void dialog.dismiss();
      });
      expect(await closing(sender), "nothing is added").toBe(false);
      const picked = leaks.watch(canaryFile(canary.fork("picked"), { size: 1_001 }));
      await sender.locator("#file").setInputFiles({
        name: picked.name,
        mimeType: picked.mime,
        buffer: picked.bytes,
      });
      await expect(sender.locator("#files")).toContainText(picked.name);
      expect(await closing(sender), "a picked file is still on the computer").toBe(false);
      await sender.getByRole("button", { name: "Lägg till hemlighet" }).click();
      expect(await closing(sender), "the box is empty").toBe(false);
      const box = sender.locator("#secrets textarea");
      const secret = base32Token(canary.fork("secret"), 40);
      leaks.watchContent("secret", secret);
      await box.fill(secret);

      // A language switch and a visit to another page load nothing and keep the secret.
      await choose(sender, "Språk", "English");
      await expect(sender).toHaveURL(`${origin}${HANDOFF_PAGE}`);
      await choose(sender, "Language", "Svenska");
      await expect(sender).toHaveURL(`${origin}${HANDOFF_PAGE_SV}`);
      const menu = sender.getByRole("navigation").first();
      await menu.getByRole("link", { name: "Så fungerar det" }).click();
      await expect(sender).toHaveURL(`${origin}/sv/hur`);
      await sender.goBack();
      await expect(box).toHaveValue(secret);
      expect(questions).toEqual([]);

      // The CLI's address is the English page's, so the browser loads it, once the person says yes.
      // Not awaited: in Firefox it waits for its whole timeout after the no.
      void sender.goto(cli.address).catch(() => {});
      await expect.poll(() => questions).toEqual(["beforeunload"]);
      await expect(sender).toHaveURL(`${origin}${HANDOFF_PAGE_SV}`);
      await expect(box).toHaveValue(secret);
      for (const record of await observed("sender").records()) {
        expect(JSON.stringify(record), leakFailed("the unused token")).not.toContain(cli.token);
      }
      await box.fill("");
      await expect.poll(() => closing(sender), "the secret is gone").toBe(false);
    } finally {
      await stop();
    }
  });
});
