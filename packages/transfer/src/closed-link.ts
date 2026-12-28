// Tells late senders that a group link takes no more submissions (decision 0227). While the page
// that made the link stays open, it keeps one `join` waiting on the link with `closed`. A sender that
// hosts the link is paired with it and sends its public key; the answer is one signal, sealed with
// the key both derive from their pairs (request.ts), so only the holder of the link's private key
// can say it: not our server, and not anyone else with the link. The sender then lets go of the link.
// The answer names that sender's latest submission here, so one whose receipt was lost hears that it
// arrived (decision 0236). It is as long for a sender without one, so our server can't tell.
//
// No peer connection is made, so a late sender learns neither the requester's network addresses nor
// the form. The server pairs no `closed` join with a sender that one has relayed to, so one from
// before this record, which drops the signal and stays on the link, isn't paired over and over.
//
// A server from before it refuses the `join` with `bad-message`: then nothing is said, as before.
// It logs nothing.

import { encodeBase64url } from "./base64url.ts";
import { deriveSignalKey, sealSignal } from "./keys.ts";
import { LINK_ID_BYTES } from "./link.ts";
import { closedMarker } from "./peer-signal.ts";
import { answerMark, deriveRequestSecret, parseJobKey, type Request } from "./request.ts";
import { connectSignaling, type SignalingClient } from "./signaling-client.ts";

/** How long a paired sender has to send its key, and then to let go of the link. */
const SENDER_MS = 5000;
/** Before the next join after a sender let go, and after anything else went wrong. */
const PAUSE_MS = 1000;
const RETRY_MS = 5000;

/** Starts answering, and returns what stops it. */
export function answerClosed(options: {
  request: Pick<Request, "linkId" | "keys">;
  /** Each sender key's latest listed answer (receiver-controller.ts). */
  listed: ReadonlyMap<string, string>;
  signalingUrl: string;
  relayUrls: readonly string[] | undefined;
  /** For tests. */
  connect?: typeof connectSignaling;
}): () => void {
  const { request, listed, signalingUrl, relayUrls, connect = connectSignaling } = options;
  const { linkId, keys } = request;
  let signaling: SignalingClient | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const drop = () => {
    clearTimeout(timer);
    void signaling?.close();
    signaling = undefined;
  };
  const again = (delay: number) => {
    drop();
    timer = setTimeout(round, delay);
  };

  /** Sends the answer, unless `current` says that its attempt is over by the time it is sealed. */
  const answer = async (
    own: SignalingClient,
    attempt: string,
    data: string,
    current: () => boolean,
  ) => {
    const jobKey = parseJobKey(data);
    if (jobKey === undefined) {
      return;
    }
    try {
      const secret = await deriveRequestSecret(keys, "recipient", linkId, jobKey);
      const key = await deriveSignalKey(secret, linkId);
      const marker = closedMarker(answerMark(listed.get(jobKey)));
      const sealed = await sealSignal(key, linkId, attempt, "r", marker);
      if (current()) {
        own.send({ t: "relay", link: linkId, data: sealed });
      }
    } catch {
      // A key that is no point on the curve: the sender's time runs out.
    }
  };

  const round = () => {
    const own = connect({ url: signalingUrl, relayUrls });
    signaling = own;
    let attempt = "";
    let paired = false;
    let keyed = false;
    own.onOpen(() => {
      clearTimeout(timer);
      attempt = encodeBase64url(crypto.getRandomValues(new Uint8Array(LINK_ID_BYTES)));
      paired = false;
      keyed = false;
      own.send({ t: "join", link: linkId, attempt, wait: true, group: true, closed: true });
    });
    own.subscribe((message) => {
      // A socket that is closing still delivers, such as an error after `host-gone`.
      if (signaling !== own) {
        return;
      }
      switch (message.t) {
        case "joined":
          paired = true;
          timer = setTimeout(() => again(PAUSE_MS), SENDER_MS);
          break;
        case "relay":
          // The sender's first relay is its key (request.ts).
          if (paired && !keyed) {
            keyed = true;
            const pairing = attempt;
            void answer(own, pairing, message.data, () => signaling === own && attempt === pairing);
          }
          break;
        case "host-gone":
          again(PAUSE_MS);
          break;
        case "refused":
          again(RETRY_MS);
          break;
        case "error":
          // `not-on-link` after a sender that left before its answer came, and any other but the older server's.
          if (message.code === "bad-message") {
            drop();
          } else {
            again(RETRY_MS);
          }
          break;
      }
    });
  };

  round();
  return drop;
}
