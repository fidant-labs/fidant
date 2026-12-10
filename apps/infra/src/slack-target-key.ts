import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";

/** The private key as FidantSignal's secret holds it, and the public key as the page reads it. */
export function newTargetKey(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privateKey: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
    publicKey: publicKey.export({ format: "jwk" }).x ?? "",
  };
}

if (import.meta.main) {
  const secretId = process.argv[2];
  if (
    secretId === undefined ||
    !/^arn:aws:secretsmanager:eu-north-1:\d{12}:secret:SlackTargetKey/.test(secretId)
  ) {
    console.error("Name the ARN of FidantSignal's SlackTargetKey secret.");
    process.exit(1);
  }
  const key = newTargetKey();
  try {
    execFileSync(
      "aws",
      [
        ...["secretsmanager", "put-secret-value", "--secret-id", secretId],
        ...["--secret-string", "file:///dev/stdin"],
        ...["--region", "eu-north-1", "--profile", "fidant-poc"],
      ],
      { input: key.privateKey, stdio: ["pipe", "ignore", "inherit"] },
    );
  } catch {
    console.error("aws stored no key, so there is no public key to commit.");
    process.exit(1);
  }
  console.log(`Public key: ${key.publicKey}`);
}
