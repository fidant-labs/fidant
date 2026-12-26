const url =
  "https://api.github.com/repos/fidant-labs/fidant/actions/workflows/served-code.yml/runs?event=schedule&status=success&per_page=1";
const maxAgeMs = 2 * 60 * 60_000;

/** Throws unless a scheduled run that started within the last 2 hours passed. The alarm adds the third hour (box.ts). */
export async function checkLastRun(get: typeof fetch, now: Date): Promise<void> {
  const response = await get(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status}`);
  }
  const { workflow_runs: runs } = (await response.json()) as {
    workflow_runs: { created_at: string }[];
  };
  const started = runs[0]?.created_at ?? "never";
  if (!(now.getTime() - Date.parse(started) < maxAgeMs)) {
    throw new Error(`the last good run started ${started}`);
  }
}
