// The browser's RTCPeerConnection for Node, from werift's polyfill class
// (pure TypeScript), shaped like apps/cli/src/rtc.ts so peer.ts can take it as
// `rtc`. The polyfill class already runs werift's "standard" compatibility:
// a fresh certificate per connection, binaryType "arraybuffer", browser-form
// candidates ("candidate:…", with usernameFragment), setLocalDescription()
// with no argument, getStats with transport and candidate-pair entries,
// setConfiguration with getConfiguration's own output, and restartIce.
// The gaps filled here:
//
// - generateCertificate: werift has it only on RTCDtlsTransport, not as a
//   static of the connection. It makes an ECDSA P-256 certificate whatever
//   the algorithm asked for, which is what peer.ts asks for anyway, and the
//   connection uses the certificate handed back to it, so a recipient's
//   commit names the fingerprint its answer carries.
// - iceUseDefaultStunServer: werift falls back to stun.l.google.com when
//   iceServers has no STUN URL. A browser doesn't, and the command must run
//   offline and reach only the servers fidant.se hands it, so it is off.
// - werift's ICE agent uses only the first STUN and the first TURN server of
//   iceServers (see its setConfiguration). fidant.se hands one of each.

import { RTCDtlsTransport } from "werift";
import { createPolyfillRTCPeerConnection } from "werift/polyfill";

const Polyfill = createPolyfillRTCPeerConnection({ iceUseDefaultStunServer: false });

export const WeriftRTC = Object.assign(Polyfill, {
  generateCertificate: () => RTCDtlsTransport.generateCertificate(),
}) as unknown as typeof RTCPeerConnection;
