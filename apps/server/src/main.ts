import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mailService } from "./mail.ts";
import { loadRelays, type Relays, readOrCreateMaster, startRelays } from "./relays.ts";
import { startServer } from "./server.ts";
import { type SiteSettings, siteSettings } from "./settings.ts";
import type { Logger } from "./signaling.ts";
import { loadSlack, loadSlackClient } from "./slack.ts";

let site: SiteSettings;
try {
  site = siteSettings(process.env);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

let root: string | undefined;
if (site.pages) {
  root = fileURLToPath(new URL("../../web/dist/", import.meta.url));
  if (!existsSync(join(root, "index.html"))) {
    console.error("The web client is not built. Run `pnpm start` from the repository root.");
    process.exit(1);
  }
}

// For tests only: how often the relays are checked (default 60 s, docs/decisions/0015-relay-switch.md),
// so the networks suite needn't wait minutes for a relay to count as down and up again.
const relayCheckEnv = process.env.RELAY_CHECK_MS;
// At most 9 digits: setInterval runs a delay over 2^31 - 1 ms every millisecond instead.
if (relayCheckEnv !== undefined && !/^[1-9]\d{3,8}$/.test(relayCheckEnv)) {
  console.error("RELAY_CHECK_MS must be a whole number of milliseconds from 1000 to 999999999.");
  process.exit(1);
}

// For tests only: where Slack's Web API is, so the e2e stack can finish an install against a stub.
const slackApi = process.env.SLACK_API_ORIGIN;
const parsedApi = slackApi === undefined ? undefined : URL.parse(slackApi);
if (
  slackApi !== undefined &&
  (!/^https?:$/.test(parsedApi?.protocol ?? "") || parsedApi?.origin !== slackApi)
) {
  console.error("SLACK_API_ORIGIN must be an http:// or https:// origin.");
  process.exit(1);
}

// stdout carries only log events, one JSON object per line, so tests can parse
// it strictly. Fields are limited to LogFields, which never carry file content,
// names, metadata, keys or relay payloads. Messages for humans go to stderr.
const log: Logger = (event, fields) => console.log(JSON.stringify({ event, ...fields }));

// The messages name no secret.
let relays: Relays | undefined;
try {
  const list = loadRelays(process.env);
  relays =
    list &&
    startRelays(
      list.relays,
      readOrCreateMaster(list.masterFile),
      log,
      relayCheckEnv === undefined ? {} : { intervalMs: Number(relayCheckEnv) },
    );
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

// The SMTP password comes from a file, so it never shows in the process environment.
let mail: ReturnType<typeof mailService>;
try {
  mail = mailService(process.env, site);
} catch (error) {
  // mailService's own messages, which echo nothing from the configuration.
  console.error((error as Error).message);
  process.exit(1);
}

// For tests only: how long after start a join for a link nobody hosts is refused as `starting`
// (default STARTING_MS in @fidant/protocol, docs/decisions/0018-restart-warm-up-window.md).
const startingEnv = process.env.STARTING_MS;
if (startingEnv !== undefined && !/^\d+$/.test(startingEnv)) {
  console.error("STARTING_MS must be a whole number of milliseconds.");
  process.exit(1);
}

const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .flatMap((address) => (address?.family === "IPv4" && !address.internal ? [address.address] : []));

const { server, signaling } = await startServer({
  port: Number(process.env.PORT ?? 8443),
  root,
  siteOrigin: site.origin,
  proxies: site.proxies,
  certDir: process.env.CERT_DIR ?? fileURLToPath(new URL("../../../.certs/", import.meta.url)),
  hosts: ["localhost", "127.0.0.1", ...lanAddresses],
  stun: site.stun,
  relays,
  log,
  mail,
  startingMs: startingEnv === undefined ? undefined : Number(startingEnv),
  keepAliveMs: site.keepAliveMs,
  slack: loadSlack(process.env),
  slackClientSecret: loadSlackClient(process.env),
  slackApi,
});

const { port } = server.address() as AddressInfo;
log("listening", { port });

// On a restart, close every socket with SERVICE_RESTART so browsers reconnect at once instead of
// counting a failure. Exit within a second even if a socket never answers its close frame.
process.once("SIGTERM", () => {
  signaling.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
});
// Only for a person at a terminal: piped stderr (CloudWatch, the e2e harness) must not get LAN addresses.
if (process.stderr.isTTY && site.pages) {
  console.error("Fidant is running. Open one of these and accept the certificate warning once:");
  for (const host of ["localhost", ...lanAddresses]) {
    console.error(`  https://${host}:${port}`);
  }
  console.error(
    "On another Mac, if the page can't be reached, allow the browser under System Settings → Privacy & Security → Local Network, then restart it.",
  );
}
