import { bankid } from "../src/stack/bankid.ts";

// `node apps/e2e/scripts/bankid.ts`: the BankID simulator on its own, for a demo. `--auto` approves
// every order by itself. PORT fixes its port. It prints no order: they hold text and personal numbers.
const running = await bankid({
  auto: process.argv.includes("--auto"),
  port: Number(process.env.PORT ?? 0),
}).start({});
const { BANKID_API_URL = "", BANKID_ROOT_FILE } = running.env ?? {};
console.log(`BankID simulator, NOT BankID: ${new URL(BANKID_API_URL).origin}/
BANKID_API_URL=${BANKID_API_URL}
BANKID_ROOT_FILE=${BANKID_ROOT_FILE}
Ctrl+C stops it.`);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => running.stop());
}
