import { checkLastRun } from "./last-run.mts";

export async function handler() {
  await checkLastRun(fetch, new Date());
}
