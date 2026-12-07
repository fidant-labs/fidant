import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { canaryFile, canaryKey, expect, test } from "../src/fixtures.ts";

// Off the stack: the route aborts it before DNS, and each engine's network block backs that up.
const outside = "https://example.com/";

test("the app loads for a sender and a recipient", async ({
  actor,
  observed,
  baseURL,
  leaks,
  canary,
}) => {
  // Nothing sends these yet; the leak check after the test must find neither.
  leaks.watch(canaryFile(canary.fork("file")));
  leaks.watchKey("fragment secret", canaryKey(canary.fork("key")));
  const actors = { sender: await actor("sender"), recipient: await actor("recipient") };

  for (const [name, { page }] of Object.entries(actors)) {
    await page.goto("/");
    expect(await page.evaluate(() => window.isSecureContext)).toBe(true);
    await expect(page.locator("#app")).not.toBeEmpty();

    const records = await observed(name).records();
    const root = new URL("/", baseURL).href;
    expect(records).toContainEqual(
      expect.objectContaining({ type: "response", url: root, status: 200 }),
    );
    expect(observed(name).blocked).toEqual([]);
  }
});

test("request bodies are recorded", async ({ page, observed, baseURL, leaks, browserName }) => {
  // The empty POST has no visible body, which is a leak-check limit finding by design.
  leaks.expectLeaks();
  await page.goto("/");
  await page.evaluate(async () => {
    await fetch("/text", { method: "POST", body: "a text body" });
    await fetch("/blob", { method: "PUT", body: new Blob([new Uint8Array([0, 1, 254, 255])]) });
    await fetch("/empty", { method: "POST" });
  });
  const requests = (await observed("default").records()).filter(
    (record) => record.type === "request",
  );
  const at = (path: string) =>
    requests.find((record) => record.url === new URL(path, baseURL).href);
  expect(at("/text")?.body).toBe(Buffer.from("a text body").toString("base64"));
  // WebKit hides Blob bodies, so the scan marks the request instead.
  if (browserName === "webkit") {
    expect(at("/blob")).toMatchObject({ bodyMissing: true });
  } else {
    expect(at("/blob")?.body).toBe("AAH+/w==");
  }
  // No engine says whether a POST without an exposed body was empty, so it is marked.
  expect(at("/empty")).toMatchObject({ bodyMissing: true });
  expect(at("/empty")?.body).toBeUndefined();
});

test("a request record carries the context's cookies", async ({ page, observed, baseURL }) => {
  await page.context().addCookies([{ name: "k", value: "plain", url: baseURL as string }]);
  await page.goto("/");
  const requests = (await observed("default").records()).filter(
    (record) => record.type === "request",
  );
  const root = requests.find((record) => record.url === new URL("/", baseURL).href);
  expect(root?.headers.cookie).toContain("k=plain");
});

test.describe("the blocker", () => {
  test.use({ allowBlocked: true });

  test("a navigation outside the stack is blocked and recorded", async ({
    page,
    observed,
    browserName,
  }) => {
    const aborted = {
      chromium: /ERR_BLOCKED_BY_CLIENT/,
      firefox: /NS_ERROR_FAILURE/,
      webkit: /Blocked by Web Inspector/,
    }[browserName];
    await expect(page.goto(outside)).rejects.toThrow(aborted);
    expect(observed("default").blocked).toEqual([
      expect.objectContaining({ url: outside, kind: "http" }),
    ]);
  });

  test("a websocket outside the stack is blocked and recorded", async ({ page, observed }) => {
    await page.goto("/");
    const closed = await page.evaluate(
      (url) =>
        new Promise<{ code: number }>((resolve) => {
          const socket = new WebSocket(url);
          socket.addEventListener("close", (event) => resolve({ code: event.code }));
        }),
      "wss://example.com/",
    );
    expect(closed.code).not.toBe(1000);
    expect(observed("default").blocked).toEqual([
      expect.objectContaining({ url: "wss://example.com/", kind: "websocket" }),
    ]);
  });
});

test.describe("the network block", () => {
  // The app's CSP would stop the socket before the network does.
  test.use({ bypassCSP: true });

  test("stops what the route lets through before it leaves this machine", async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName === "webkit" && process.platform === "darwin",
      "WebKit on macOS never proxies this machine's own addresses",
    );
    const ip = Object.values(networkInterfaces())
      .flat()
      .find((address) => address?.family === "IPv4" && !address.internal)?.address;
    if (!ip && process.env.CI) {
      throw new Error("the network block needs an IPv4 address besides loopback");
    }
    test.skip(!ip, "this machine has no IPv4 address but loopback");
    let connections = 0;
    const sentinel = createServer((socket) => {
      connections++;
      socket.destroy();
    });
    await new Promise<void>((resolve) => sentinel.listen(0, ip, resolve));
    const address = sentinel.address();
    const port = typeof address === "object" ? address?.port : undefined;
    try {
      // Page routes take precedence over the recorder's, which would abort these first.
      await page.route(`https://${ip}:${port}/`, (route) => route.continue());
      await page.routeWebSocket(`wss://${ip}:${port}/`, (ws) => {
        ws.connectToServer();
      });
      await page.goto("/");
      await page.evaluate(
        (url) =>
          new Promise((resolve) => {
            new WebSocket(url).addEventListener("close", resolve);
          }),
        `wss://${ip}:${port}/`,
      );
      await page.goto(`https://${ip}:${port}/`).catch(() => {});
      expect(connections, "connections that reached this machine's own address").toBe(0);
    } finally {
      sentinel.close();
    }
  });
});

test("a request outside the stack fails the test by default", async ({ page }) => {
  // Expected to fail: the fixture's teardown fails any test whose browser left the stack.
  test.fail();
  await page.goto(outside).catch(() => {});
});

test("a context without a recorder fails the test", async ({ browser }) => {
  // Expected to fail: the fixture's teardown fails any test that left a context unrecorded.
  test.fail();
  await browser.newContext();
});

test("each page has its own tab title", async ({ page }) => {
  for (const [path, title] of [
    ["/", "Fidant: private file transfer"],
    ["/send", "Send a file or secret – Fidant"],
    ["/send/file", "Send a file or secret – Fidant"],
    ["/send/secret", "Send a file or secret – Fidant"],
    ["/privacy", "Privacy – Fidant"],
    ["/how", "What Fidant is – Fidant"],
    ["/how/overview", "How it works – Fidant"],
    ["/r/unknown", "Receive – Fidant"],
  ] as const) {
    await page.goto(path);
    await expect(page).toHaveTitle(title);
  }
});

test("the language and theme menus are in the footer at every width, clear of the send page's bottom bar", async ({
  page,
}) => {
  await page.goto("/send");
  const footer = page.locator("footer");
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator("header").getByRole("button")).toHaveCount(0);
    await expect(footer.getByRole("button", { name: "Language: English" })).toBeVisible();
    await expect(footer.getByRole("button", { name: "Theme: System" })).toBeVisible();
  }

  await footer.getByRole("button", { name: "Theme" }).click();
  await expect(page.getByRole("menu")).toBeInViewport({ ratio: 1 });
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(footer.getByRole("button", { name: "Theme: Dark" })).toBeVisible();
});
