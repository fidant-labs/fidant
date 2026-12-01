import assert from "node:assert/strict";
import { after, test } from "node:test";
import { cleanup } from "node-datachannel";
import { sdpFingerprint } from "../../web/src/lib/check.ts";
import { NodeRTC } from "./rtc.ts";

// libdatachannel's threads keep the process alive until cleaned up.
after(() => cleanup());

test("setLocalDescription() with no argument makes an offer with one sha-256 fingerprint", async () => {
  const pc = new NodeRTC({
    iceServers: [],
    certificates: [
      await NodeRTC.generateCertificate({ name: "ECDSA", namedCurve: "P-256" } as EcKeyGenParams),
    ],
  });
  try {
    pc.createDataChannel("fidant", { ordered: true });
    await pc.setLocalDescription();
    assert.equal(pc.localDescription?.type, "offer");
    assert.match(
      sdpFingerprint(pc.localDescription?.sdp ?? "") ?? "",
      /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/,
    );
  } finally {
    pc.close();
  }
});

test("candidates come out in the browser's form, without the SDP line's a=", async () => {
  const pc = new NodeRTC({ iceServers: [] });
  try {
    const first = new Promise<RTCIceCandidate>((resolve) => {
      pc.onicecandidate = (event) => {
        if (event.candidate) {
          resolve(event.candidate);
        }
      };
    });
    pc.createDataChannel("fidant", { ordered: true });
    await pc.setLocalDescription();
    const candidate = await first;
    assert.match(candidate.candidate, /^candidate:/);
    assert.equal(candidate.sdpMid, "0");
  } finally {
    pc.close();
  }
});

test("each connection gets its own certificate", async () => {
  const fingerprints = [];
  for (let i = 0; i < 2; i++) {
    const pc = new NodeRTC({ iceServers: [] });
    pc.createDataChannel("fidant");
    await pc.setLocalDescription();
    fingerprints.push(sdpFingerprint(pc.localDescription?.sdp ?? ""));
    pc.close();
  }
  assert.notEqual(fingerprints[0], fingerprints[1]);
});
