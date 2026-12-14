import { readFileSync } from "node:fs";
import { relayName, signalName, signals } from "./config.ts";

export function renderRelayUserData(relay: { id: string }): string {
  const script = readFileSync(new URL("../relay/install.sh", import.meta.url), "utf8");
  return [
    "#!/bin/sh",
    `RELAY_ID=${relay.id}`,
    `RELAY_NAME=${relayName(relay.id)}`,
    `APP_URL=https://${signalName(signals[0]?.id ?? "")}`,
    "export RELAY_ID RELAY_NAME APP_URL",
    script.slice(script.indexOf("\n") + 1),
  ].join("\n");
}
