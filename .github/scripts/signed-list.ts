import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const REPO = "fidant-labs/fidant";
const SIGNER = `https://github.com/${REPO}/.github/workflows/release-jobs.yml@refs/heads/main`;
const BRANCH = "refs/heads/production";
const STORE = `https://api.github.com/repos/${REPO}/attestations`;
const PAGES_READ = 10;
/** GitHub's limit for one attestation. */
const MOST_FILES = 1024;
/** The names that release-jobs.yml's attest job signs, without a `.` or `..` part, which no file there has. */
const FILE = /^(?!(?:.*\/)?\.\.?(?:\/|$))[\w.-]+(?:\/[\w.-]+)*$/;

/** The SHA-256 of each file by its path. */
export type Files = Map<string, string>;
type Statement = {
  subject?: { name?: unknown; digest?: Record<string, unknown> }[];
  predicate?: {
    buildDefinition?: { resolvedDependencies?: { digest?: { gitCommit?: unknown } }[] };
  };
};
/** A bundle and what it says, before anyone checked who signed it. */
export type Claim = { bundle: unknown; files: Files };
/** The claims a place holds for a commit, or why it gave none. It is `silent` when its answer doesn't tell whether it holds one. */
export type Lookup = { claims: Claim[]; why: string; silent: boolean };

function filesOf(statement: Statement): Files {
  const files: Files = new Map();
  const subjects = statement.subject ?? [];
  if (subjects.length > MOST_FILES) {
    throw new Error("the list is too long");
  }
  for (const { name, digest } of subjects) {
    const sha256 = digest?.sha256;
    if (
      typeof name !== "string" ||
      !FILE.test(name) ||
      typeof sha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(sha256)
    ) {
      throw new Error("the list holds an entry that is not a file's path and SHA-256");
    }
    if (files.has(name)) {
      throw new Error("the list names a path twice");
    }
    files.set(name, sha256);
  }
  return files;
}

/** What `bundle` says, or undefined when that is no list of `commit`'s files. */
export function claimOf(bundle: unknown, commit: string): Claim | undefined {
  try {
    const { payload } = (bundle as { dsseEnvelope: { payload: string } }).dsseEnvelope;
    const statement = JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as Statement;
    const [source] = statement.predicate?.buildDefinition?.resolvedDependencies ?? [];
    return source?.digest?.gitCommit === commit ? { bundle, files: filesOf(statement) } : undefined;
  } catch {
    return undefined;
  }
}

const get = (url: string, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(60_000) });

/** Quoted, so no answer from outside can start a line of a workflow's log. */
export const quoted = (error: unknown): string =>
  JSON.stringify(String(error instanceof Error ? (error.cause ?? error) : error));

/** The copy of `commit`'s list that the release published at `url`. */
export async function published(url: string, commit: string): Promise<Lookup> {
  try {
    const response = await get(url);
    if (response.status !== 200) {
      return {
        claims: [],
        why: `it answered ${response.status}`,
        silent: response.status !== 404,
      };
    }
    const text = await response.text();
    let bundle: unknown;
    try {
      bundle = JSON.parse(text);
    } catch {}
    const claim = claimOf(bundle, commit);
    return {
      claims: claim ? [claim] : [],
      why: "what it holds is no list of this commit's files",
      silent: false,
    };
  } catch (error) {
    return { claims: [], why: `it gave no answer: ${quoted(error)}`, silent: true };
  }
}

/** The lists of `commit` in GitHub's attestation store that name a file with one of `digests`. GitHub answers without a sign-in. */
export async function stored(
  digests: string[],
  commit: string,
  token = process.env.GITHUB_TOKEN,
): Promise<Lookup> {
  const headers = {
    "x-github-api-version": "2022-11-28",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  let unread = "";
  try {
    for (const digest of new Set(digests)) {
      let next: string | undefined = `${STORE}/sha256:${digest}?per_page=100`;
      for (let page = 0; next; page++) {
        if (page === PAGES_READ) {
          unread = `it holds more than ${PAGES_READ * 100} attestations of one file`;
          break;
        }
        const response: Response = await get(next, headers);
        if (response.status === 404) {
          break;
        }
        if (!response.ok) {
          throw new Error(`it answered ${response.status}`);
        }
        const { attestations } = (await response.json()) as {
          attestations: { bundle: unknown }[];
        };
        // ponytail: GitHub can answer with only a link to a Snappy file, as it does for cli/cli. Read those too if it starts to do so here.
        if (attestations.some(({ bundle }) => !bundle)) {
          unread = "it gave an attestation without its content";
        }
        const claims = attestations.flatMap(({ bundle }) => claimOf(bundle, commit) ?? []);
        if (claims.length > 0) {
          return { claims, why: "", silent: false };
        }
        const link = response.headers.get("link")?.match(/<([^>]+)>; rel="next"/)?.[1];
        next = link?.startsWith("https://api.github.com/") ? link : undefined;
      }
    }
  } catch (error) {
    unread = `it gave no answer: ${quoted(error)}`;
  }
  return {
    claims: [],
    why: unread || "it holds no usable list of this commit for the files asked about",
    silent: unread !== "",
  };
}

type Verified = {
  verificationResult?: {
    signature?: { certificate?: Record<string, unknown> };
    verifiedTimestamps?: { type?: unknown }[];
    statement?: Statement;
  };
};
export type Gh = (args: string[]) => string;

export const runGh: Gh = (args) => {
  try {
    return execFileSync("gh", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error("the GitHub CLI, gh, is not installed (it needs no sign-in for this)");
    }
    const said = String((error as { stderr?: unknown }).stderr ?? "").trim();
    throw new Error(`gh attestation verify refused it: ${JSON.stringify(said.slice(-500))}`);
  }
};

/**
 * Throws unless release-jobs.yml on main signed `claim` on GitHub's own runners, for `commit` on the production branch,
 * and Sigstore's public log holds it. gh wants a file that the list names: `file` is the content of any one.
 */
export function verify(claim: Claim, commit: string, file: Buffer, gh: Gh): void {
  const dir = mkdtempSync(join(tmpdir(), "signed-list-"));
  let output: string;
  try {
    writeFileSync(join(dir, "file"), file);
    writeFileSync(join(dir, "bundle.json"), JSON.stringify(claim.bundle));
    output = gh([
      ...["attestation", "verify", join(dir, "file"), "--bundle", join(dir, "bundle.json")],
      ...["--repo", REPO, "--cert-identity", SIGNER],
      ...["--source-ref", BRANCH, "--source-digest", commit],
      ...["--deny-self-hosted-runners", "--format", "json"],
    ]);
  } finally {
    rmSync(dir, { recursive: true });
  }
  const results = JSON.parse(output) as Verified[];
  const result = results.length === 1 ? results[0]?.verificationResult : undefined;
  const certificate = result?.signature?.certificate ?? {};
  for (const [field, expected] of Object.entries({
    subjectAlternativeName: SIGNER,
    issuer: "https://token.actions.githubusercontent.com",
    sourceRepositoryURI: `https://github.com/${REPO}`,
    sourceRepositoryRef: BRANCH,
    sourceRepositoryDigest: commit,
    runnerEnvironment: "github-hosted",
  })) {
    if (certificate[field] !== expected) {
      throw new Error(
        `its certificate's ${field} is ${JSON.stringify(certificate[field])}, not ${expected}`,
      );
    }
  }
  if (!result?.verifiedTimestamps?.some(({ type }) => type === "Tlog")) {
    throw new Error("Sigstore's public log doesn't hold it");
  }
  if (!isDeepStrictEqual(filesOf(result.statement ?? {}), claim.files)) {
    throw new Error("gh verified another list than the one compared");
  }
}
