import {
  DeleteKeyPairCommand,
  GetKeyPairCommand,
  ImportKeyPairCommand,
  LightsailClient,
} from "@aws-sdk/client-lightsail";
import { handle } from "./key-pair.mts";

const lightsail = new LightsailClient({});

const deps = {
  getKeyPair: (keyPairName) => lightsail.send(new GetKeyPairCommand({ keyPairName })),
  importKeyPair: (keyPairName, publicKeyBase64) =>
    lightsail.send(new ImportKeyPairCommand({ keyPairName, publicKeyBase64 })),
  deleteKeyPair: (keyPairName) => lightsail.send(new DeleteKeyPairCommand({ keyPairName })),
  async respond(url, body) {
    const response = await fetch(url, { method: "PUT", headers: { "content-type": "" }, body });
    if (!response.ok) {
      throw new Error(`CloudFormation's response URL answered ${response.status}`);
    }
  },
};

export async function handler(event) {
  await handle(event, deps);
}
