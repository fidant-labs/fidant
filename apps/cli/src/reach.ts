// Checks that the Fidant server answers before the command starts, so a wrong
// origin or an untrusted certificate gets a clear message instead of a
// signaling socket that keeps reconnecting.

const CERTIFICATE = new Set([
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

/** Why the origin can't be used, in words for a person, or undefined when it answers. */
export function reachProblem(origin: string, code: string | undefined): string {
  const local = /^https:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
  if (code && CERTIFICATE.has(code)) {
    return local
      ? `${origin} uses a certificate Node doesn't trust (${code}). For the local server, run with NODE_EXTRA_CA_CERTS=.certs/cert.pem from the repository root.`
      : `${origin} uses a certificate Node doesn't trust (${code}).`;
  }
  if (code === "ECONNREFUSED") {
    return `Nothing answers at ${origin}.${local ? " Is the local server running (pnpm start)?" : ""}`;
  }
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return `Can't find ${new URL(origin).host}. Check the address and your connection.`;
  }
  return `Can't reach ${origin}${code ? ` (${code})` : ""}.`;
}

/** The system's code for a failed fetch, like ECONNREFUSED, or "timeout". */
export function errorCode(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: unknown } }).cause;
  return typeof cause?.code === "string"
    ? cause.code
    : (error as Error).name === "TimeoutError"
      ? "timeout"
      : undefined;
}

export async function checkReach(
  origin: string,
  fetcher: typeof fetch = fetch,
): Promise<string | undefined> {
  try {
    await fetcher(origin, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    return undefined;
  } catch (error) {
    return reachProblem(origin, errorCode(error));
  }
}
