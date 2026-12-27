import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { relayName, signalName, signals } from "./config.ts";

/** Drops comment lines to fit Lightsail's limit; the digest makes a changed comment still replace the box. */
export function renderRelayUserData(relay: { id: string }): string {
  const script = readFileSync(new URL("../relay/install.sh", import.meta.url), "utf8");
  return [
    "#!/bin/sh",
    `RELAY_ID=${relay.id}`,
    `RELAY_NAME=${relayName(relay.id)}`,
    `APP_URL=https://${signalName(signals[0]?.id ?? "")}`,
    "export RELAY_ID RELAY_NAME APP_URL",
    `# install.sh ${createHash("sha256").update(script).digest("hex").slice(0, 16)}`,
    ...script
      .split("\n")
      .slice(1)
      .filter((line) => !/^\s*#(?!!)/.test(line)),
  ].join("\n");
}
