const url =
  "https://api.github.com/repos/fidant-labs/fidant/actions/workflows/served-code.yml/runs?event=schedule&status=success&per_page=1";
const maxAgeMs = 24 * 60 * 60_000;

export async function handler({ time }) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status}`);
  }
  const { workflow_runs: runs } = await response.json();
  const started = runs[0]?.created_at ?? "never";
  // The clock too, so a time in the past can't make an old run pass. A date that can't be read gives NaN, which throws below.
  const age = Math.max(Date.parse(time), Date.now()) - Date.parse(started);
  if (!(age < maxAgeMs)) {
    throw new Error(
      `No good scheduled run in the 24 hours before ${time}. The last one started ${started}.`,
    );
  }
  return `The last good scheduled run started ${started}.`;
}
