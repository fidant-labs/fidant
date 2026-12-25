import { spawnSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// For tests only. It imports nothing from pki.ts or signature.ts, so a mistake there can't hide here.

export interface Certificates {
  user: X509Certificate;
  /** The user's issuer first, no root. */
  intermediates: X509Certificate[];
}

/** Steps 1 to 6: everything about certificates, with the openssl command as the judge. */
export function checkOcsp(
  ocspResponse: string,
  signature: string,
  { user, intermediates }: Certificates,
  rootPem: string,
): void {
  const dir = mkdtempSync(join(tmpdir(), "fidant-bankid-verify-"));
  try {
    const file = (name: string, content: string | Buffer) => {
      writeFileSync(join(dir, name), content);
      return name;
    };
    const openssl = (...args: string[]) => {
      const run = spawnSync("openssl", args, { cwd: dir, encoding: "utf8" });
      if (run.error) {
        throw run.error;
      }
      return run.stdout + run.stderr;
    };
    const root = file("root.pem", rootPem);
    const chain = file("chain.pem", intermediates.join(""));
    const issuer = file("issuer.pem", String(intermediates[0]));
    const cert = file("user.pem", String(user));
    const response = file("ocsp.der", Buffer.from(ocspResponse, "base64"));

    const answer = openssl(
      ...["ocsp", "-respin", response, "-no_nonce", "-resp_text"],
      ...["-issuer", issuer, "-cert", cert, "-CAfile", root, "-verify_other", chain],
    );
    if (!answer.includes("Response verify OK")) {
      throw new Error(`Steps 1 and 2, the OCSP response's signer and signature: ${answer}`);
    }
    if (!/^user\.pem: good$/m.test(answer)) {
      throw new Error(`Step 3, the certificate's status: ${answer}`);
    }
    const trusted = openssl("verify", "-CAfile", root, "-untrusted", chain, cert);
    if (trusted.trim() !== "user.pem: OK") {
      throw new Error(`Step 4, the user's certificate chain: ${trusted}`);
    }
    const responder = new X509Certificate(
      /-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/.exec(answer)?.[0] ?? "",
    );
    const bank = intermediates[0] as X509Certificate;
    for (const issued of [user, responder]) {
      if (issued.issuer !== bank.subject || !issued.verify(bank.publicKey)) {
        throw new Error("Step 5, the responder and the user have different issuers.");
      }
    }
    // openssl prints the nonce with its two-byte OCTET STRING header, 0420.
    const nonce = /OCSP Nonce:\s+0420([0-9A-F]{64})\s/.exec(answer)?.[1]?.toLowerCase();
    if (!nonce?.startsWith(createHash("sha1").update(signature, "utf8").digest("hex"))) {
      throw new Error("Step 6, the OCSP nonce is not made from this signature.");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
