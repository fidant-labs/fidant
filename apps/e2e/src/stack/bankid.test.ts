import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { testIdentities } from "../bankid/pki.ts";
import { verifyCompletion } from "../bankid/verify.ts";
import { bankid } from "./bankid.ts";

async function sign(apiUrl: string) {
  const call = async (method: string, body: object) => {
    const res = await fetch(`${apiUrl}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await res.json()) as {
      orderRef: string;
      completionData: { signature: string; ocspResponse: string };
    };
  };
  const userVisibleData = Buffer.from("Hemlig text").toString("base64");
  const { orderRef } = await call("sign", { endUserIp: "192.0.2.1", userVisibleData });
  return (await call("collect", { orderRef })).completionData;
}

test("the service hands on its address and root, and removes the root when it stops", async () => {
  const running = await bankid({ auto: true }).start({});
  const { BANKID_API_URL = "", BANKID_ROOT_FILE = "" } = running.env ?? {};
  verifyCompletion(await sign(BANKID_API_URL), readFileSync(BANKID_ROOT_FILE, "utf8"));
  assert.equal(running.url, undefined);
  await running.stop();
  assert.ok(!existsSync(BANKID_ROOT_FILE));
  await assert.rejects(fetch(BANKID_API_URL));
});

test("the demo command prints its settings, and nothing of an order", async () => {
  const script = fileURLToPath(new URL("../../scripts/bankid.ts", import.meta.url));
  const child = spawn(process.execPath, [script, "--auto"], {
    env: { ...process.env, PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
  }
  const closed = once(child, "close");
  while (!output.includes("Ctrl+C")) {
    await Promise.race([
      once(child.stdout, "data"),
      closed.then(() => assert.fail(`The command ended early: ${output}`)),
    ]);
  }
  const started = output;
  const rootFile = /^BANKID_ROOT_FILE=(.+)$/m.exec(started)?.[1] ?? "";
  const { signature } = await sign(/^BANKID_API_URL=(.+)$/m.exec(started)?.[1] ?? "");
  assert.ok(signature);
  child.kill("SIGTERM");
  assert.deepEqual(await closed, [0, null]);
  assert.equal(output, started);
  for (const { personalNumber, surname } of testIdentities) {
    assert.ok(!output.includes(personalNumber) && !output.includes(surname));
  }
  assert.ok(!existsSync(rootFile));
});
