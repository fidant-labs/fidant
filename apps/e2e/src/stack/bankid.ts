import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startSimulator } from "../bankid/server.ts";
import type { Service } from "./service.ts";

/**
 * The BankID simulator, for the server to call as it would BankID. It has no `url`: the page that
 * stands in for the BankID app is at BANKID_API_URL's origin, and no page of ours may reach it.
 */
export const bankid = (options: { auto?: boolean; port?: number } = {}): Service => ({
  name: "bankid",
  start: async () => {
    const simulator = await startSimulator(options);
    const dir = await mkdtemp(join(tmpdir(), "fidant-e2e-bankid-"));
    const rootFile = join(dir, "root.pem");
    await writeFile(rootFile, simulator.rootPem);
    return {
      name: "bankid",
      env: { BANKID_API_URL: simulator.apiUrl, BANKID_ROOT_FILE: rootFile },
      stop: async () => {
        await simulator.stop();
        await rm(dir, { recursive: true, force: true });
      },
    };
  },
});
