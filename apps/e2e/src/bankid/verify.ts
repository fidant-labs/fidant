import { spawnSync } from "node:child_process";
import { createHash, verify, X509Certificate } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// For tests only. It imports nothing from pki.ts or signature.ts, so a mistake there can't hide here.

interface Certificates {
  user: X509Certificate;
  /** The user's issuer first, no root. */
  intermediates: X509Certificate[];
}

/**
 * BankID's seven steps ("Verifying signatures" in its documentation), on a completed order and the
 * root the caller trusts. Returns the signed XML, or throws naming the step that failed.
 */
export function verifyCompletion(
  completion: { signature: string; ocspResponse: string },
  rootPem: string,
): string {
  const xml = Buffer.from(completion.signature, "base64").toString();
  const certificates = readCertificates(xml);
  checkOcsp(completion.ocspResponse, completion.signature, certificates, rootPem);
  checkXml(xml, certificates.user);
  return xml;
}

function readCertificates(xml: string): Certificates {
  const found = [...only(xml, "KeyInfo").matchAll(/<X509Certificate>([^<]+)</g)].map(
    ([, base64]) => new X509Certificate(Buffer.from(base64 as string, "base64")),
  );
  const [user, ...intermediates] = found;
  if (!user || intermediates.length === 0) {
    throw new Error("The signature holds no certificate chain.");
  }
  return { user, intermediates };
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

const dsig = "http://www.w3.org/2000/09/xmldsig#";
const signedDataType = "http://www.bankid.com/signature/v1.0.0/types";
const c14n = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const reference = (attributes: string) =>
  `<Reference ${attributes}><Transforms><Transform Algorithm="${c14n}"></Transform></Transforms>` +
  '<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></DigestMethod>' +
  "<DigestValue></DigestValue></Reference>";
/** BankID's signature profile for SignedInfo, without the digests. It also allows RSA-SHA1, refused here. */
const signedInfoForm =
  `<SignedInfo xmlns="${dsig}"><CanonicalizationMethod Algorithm="${c14n}"></CanonicalizationMethod>` +
  '<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></SignatureMethod>' +
  reference(`Type="${signedDataType}" URI="#bidSignedData"`) +
  `${reference('URI="#bidKeyInfo"')}</SignedInfo>`;

/** Step 7: the XML signature, over the raw bytes of each element, which BankID writes canonically. */
function checkXml(xml: string, user: X509Certificate): void {
  const signedInfo = only(xml, "SignedInfo");
  const digests: string[] = [];
  const form = signedInfo.replace(/(?<=<DigestValue>)[^<]*/g, (digest) => {
    digests.push(digest);
    return "";
  });
  if (form !== signedInfoForm) {
    throw new Error("Step 7, SignedInfo does not follow BankID's signature profile.");
  }
  const value = textOf(xml, "SignatureValue");
  if (!verify("sha256", Buffer.from(signedInfo), user.publicKey, Buffer.from(value, "base64"))) {
    throw new Error("Step 7, the signature does not match SignedInfo.");
  }
  for (const [i, [name, id, namespace]] of [
    ["bankIdSignedData", "bidSignedData", signedDataType] as const,
    ["KeyInfo", "bidKeyInfo", dsig] as const,
  ].entries()) {
    const element = only(xml, name);
    // Canonical XML repeats the namespace an element inherits, so raw bytes without it are not canonical.
    if (!element.startsWith(`<${name} xmlns="${namespace}" Id="${id}">`)) {
      throw new Error(`Step 7, ${name} is not ${id} in canonical form.`);
    }
    if (createHash("sha256").update(element).digest("base64") !== digests[i]) {
      throw new Error(`Step 7, the digest of ${id} does not match.`);
    }
  }
}

/** The one element with this name, tags included. */
export function only(xml: string, name: string): string {
  const [match, ...more] = xml.match(new RegExp(`<${name}[ >].*?</${name}>`, "gs")) ?? [];
  if (!match || more.length > 0) {
    throw new Error(`The signature must hold one ${name}.`);
  }
  return match;
}

/** The text of the one element `name`, which holds no other element. */
export function textOf(xml: string, name: string): string {
  const element = only(xml, name);
  return element.slice(element.indexOf(">") + 1, element.lastIndexOf("</"));
}
