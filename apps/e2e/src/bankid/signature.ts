import { createHash, randomBytes, sign } from "node:crypto";
import { type Holder, mark, type Pki } from "./pki.ts";

export interface Signed {
  kind: "auth" | "sign";
  /** Base64, as the relying party sent it. */
  visible?: string | undefined;
  hidden?: string | undefined;
  markdown?: boolean;
}

const dsig = "http://www.w3.org/2000/09/xmldsig#";
const types = "http://www.bankid.com/signature/v1.0.0/types";
const c14n = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const sha256 = "http://www.w3.org/2001/04/xmlenc#sha256";
const base64 = (text: string) => Buffer.from(text).toString("base64");

/**
 * BankID's `signature`: base64 of an XML signature over what the user saw. Each signed element is
 * written in its canonical form (own xmlns, sorted attributes, end tags), so its bytes are hashed as they are.
 */
export function signOrder(order: Signed, holder: Holder, pki: Pki): string {
  const certificates = [holder.cert, ...pki.intermediates]
    .map((cert) => `<X509Certificate>${cert.raw.toString("base64")}</X509Certificate>`)
    .join("");
  const keyInfo = `<KeyInfo xmlns="${dsig}" Id="bidKeyInfo"><X509Data>${certificates}</X509Data></KeyInfo>`;

  const format = order.markdown ? ' format="simpleMarkdownV1"' : "";
  const visible = order.visible
    ? `<usrVisibleData charset="UTF-8"${format} visible="wysiwys">${order.visible}</usrVisibleData>`
    : "";
  const hidden = order.hidden ? `<usrNonVisibleData>${order.hidden}</usrNonVisibleData>` : "";
  const server =
    `<name>${base64(`cn=${mark},name=${mark},serialNumber=0000000000,o=${mark},c=SE`)}</name>` +
    `<nonce>${randomBytes(20).toString("base64")}</nonce>` +
    `<displayName>${base64(mark)}</displayName>`;
  const client =
    `<funcId>${order.kind === "auth" ? "Identification" : "Signing"}</funcId>` +
    `<version>${base64(mark)}</version>` +
    `<env><ai><type>${base64("ANDROID")}</type><deviceInfo>${base64(mark)}</deviceInfo>` +
    `<uhi>${holder.uhi}</uhi></ai></env>`;
  const signedData =
    `<bankIdSignedData xmlns="${types}" Id="bidSignedData">${visible}${hidden}` +
    `<srvInfo>${server}</srvInfo><clientInfo>${client}</clientInfo></bankIdSignedData>`;

  const signedInfo =
    `<SignedInfo xmlns="${dsig}"><CanonicalizationMethod Algorithm="${c14n}"></CanonicalizationMethod>` +
    '<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></SignatureMethod>' +
    reference(`Type="${types}" URI="#bidSignedData"`, signedData) +
    `${reference('URI="#bidKeyInfo"', keyInfo)}</SignedInfo>`;
  const value = sign("sha256", Buffer.from(signedInfo), holder.key).toString("base64");
  return base64(
    `<?xml version="1.0" encoding="UTF-8" standalone="no"?><Signature xmlns="${dsig}">${signedInfo}` +
      `<SignatureValue>${value}</SignatureValue>${keyInfo}<Object>${signedData}</Object></Signature>`,
  );
}

function reference(attributes: string, element: string): string {
  const digest = createHash("sha256").update(element).digest("base64");
  return (
    `<Reference ${attributes}><Transforms><Transform Algorithm="${c14n}"></Transform></Transforms>` +
    `<DigestMethod Algorithm="${sha256}"></DigestMethod><DigestValue>${digest}</DigestValue></Reference>`
  );
}
