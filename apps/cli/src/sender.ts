// The command's sender: hosts any number of links on the signaling server and
// sends the file over WebRTC to each browser that opens one, with the send page's
// own modules: the link, signal sealing and the peer (peer.ts), the frame
// protocol with its backpressure (send-file.ts) and the sender reducer
// (sender-state.ts). Only the wiring the page does in SendPage.tsx is repeated
// here, without its UI. The menu (menu.ts) and `fidant send` (send.ts) are views
// of this one controller.
//
// What the page does that this does not, yet (FID-519):
// - Relay: allowed links get their TURN servers when the connection is made,
//   not after a stall as on the page, because node-datachannel can't restart
//   ICE. For the same reason there is no recovery after a drop (0031).
// - No `resume` (0033): a dropped signaling socket ends the attempts in
//   progress, as `server-lost` does on a page without tokens.
// - No safety number and no email: every link is a plain one.
//
// Nothing here prints the file's content or a key. The links carry their
// secrets; the views decide what to do with them (FID-516).

import { openAsBlob } from "node:fs";
import { basename } from "node:path";
import type { ConnectionPath, IceServer, ServerMessage } from "@fidant/protocol";
import { deriveSignalKey } from "../../web/src/lib/keys.ts";
import { createLink } from "../../web/src/lib/link.ts";
import { createSenderPeer, type OpenPath, type Peer } from "../../web/src/lib/peer.ts";
import { hashFile, sendFile } from "../../web/src/lib/send-file.ts";
import {
  findRecipient,
  hostedLinks,
  initialSenderState,
  isActive,
  refusesRelay,
  SETUP_TIMEOUT_MS,
  type SenderAction,
  type SenderEffect,
  type SenderState,
  update,
} from "../../web/src/lib/sender-state.ts";
import { connectSignaling } from "../../web/src/lib/signaling-client.ts";
import { NodeRTC } from "./rtc.ts";

export type SenderOptions = {
  path: string;
  /** Like https://fidant.se. Links are built on it. */
  origin: string;
  /** Defaults to wss://<origin's host>/signal. */
  signalingUrl?: string;
  /** Whether our relay may carry a transfer that can't connect directly. */
  relay?: boolean;
  /** Status lines for a person; never file content or keys. */
  log(line: string): void;
  /** Called after every change to the recipients. */
  onChange?(state: SenderState): void;
};

export type Sender = {
  readonly file: { name: string; size: number };
  state(): SenderState;
  /** Adds a recipient and hosts its link. Returns the link's ID, or undefined at the limit. */
  add(name: string): string | undefined;
  /** Stops a recipient's transfer and drops its link. */
  remove(linkId: string): void;
  close(): void;
};

type Connection = {
  abort: AbortController;
  peer?: Peer;
  /** Relay data that came before the peer existed. */
  early: string[];
  deadline?: ReturnType<typeof setTimeout>;
  pathSent?: boolean;
  /** Resolves once the path was read and reported, so the socket can close after it. */
  pathDone?: Promise<void>;
};

export function signalingUrlFor(origin: string): string {
  return `wss://${new URL(origin).host}/signal`;
}

/** True once a recipient can't change any more without a new join. */
export function settled(state: SenderState): boolean {
  return (
    state.recipients.length > 0 &&
    state.recipients.every(
      (r) => r.status === "delivered" || r.status === "failed" || r.status === "declined",
    )
  );
}

/**
 * The peer connection class for one connection. With the relay allowed it
 * starts with every server the join named, TURN included: the page adds TURN
 * only after a stall and restarts ICE, which node-datachannel can't do.
 */
function rtcFor(iceServers: IceServer[], relay: boolean): typeof RTCPeerConnection {
  if (!relay) {
    return NodeRTC;
  }
  const Base = NodeRTC as unknown as new (config?: RTCConfiguration) => RTCPeerConnection;
  class WithRelay extends Base {
    constructor(config: RTCConfiguration = {}) {
      super({ ...config, iceServers });
    }
  }
  return Object.assign(WithRelay, {
    generateCertificate: NodeRTC.generateCertificate,
  }) as unknown as typeof RTCPeerConnection;
}

export async function createSender(options: SenderOptions): Promise<Sender> {
  const { origin, log } = options;
  const relay = options.relay ?? false;
  const blob = await openAsBlob(options.path);
  const file = new File([blob], basename(options.path));
  const hashing = new AbortController();
  const sha256 = hashFile(file, hashing.signal);
  // Rejections surface through sendFile; this keeps an early one from being unhandled.
  sha256.catch(() => {});

  let state = initialSenderState;
  const connections = new Map<string, Connection>();
  const signaling = connectSignaling({ url: options.signalingUrl ?? signalingUrlFor(origin) });
  let connected = false;

  const host = () => {
    if (connected) {
      signaling.send({ t: "host", links: hostedLinks(state), turn: relay });
    }
  };

  const sendPath = (linkId: string, connection: Connection, path: ConnectionPath) => {
    if (!connection.pathSent) {
      connection.pathSent = true;
      signaling.send({ t: "path", link: linkId, path });
    }
  };

  const closeConnection = (linkId: string) => {
    const connection = connections.get(linkId);
    if (!connection) {
      return;
    }
    connections.delete(linkId);
    clearTimeout(connection.deadline);
    connection.abort.abort(new Error("connection closed"));
    connection.peer?.close();
  };

  const nameOf = (linkId: string) => findRecipient(state, linkId)?.name || "The recipient";

  const startConnection = async (linkId: string, attempt: string, iceServers: IceServer[]) => {
    const recipient = findRecipient(state, linkId);
    if (!recipient) {
      return;
    }
    closeConnection(linkId);
    const connection: Connection = { abort: new AbortController(), early: [] };
    connections.set(linkId, connection);
    connection.deadline = setTimeout(() => {
      if (connections.get(linkId) === connection) {
        sendPath(linkId, connection, "failed");
        log(`${nameOf(linkId)}: the connection did not open in time.`);
        dispatch({ type: "timeout", linkId });
      }
    }, SETUP_TIMEOUT_MS);

    const signalKey = await deriveSignalKey(recipient.secret, linkId);
    if (connection.abort.signal.aborted) {
      return;
    }
    const onPath = (path: OpenPath) => {
      const latest = findRecipient(state, linkId);
      if (latest) {
        sendPath(linkId, connection, refusesRelay(latest, attempt, path) ? "failed" : path);
        dispatch({ type: "path", linkId, attempt, path });
      }
    };
    const allowed = relay && recipient.turn !== false;
    connection.peer = createSenderPeer({
      signaling,
      linkId,
      attempt,
      signalKey,
      iceServers,
      check: false,
      rtc: rtcFor(iceServers, allowed),
      onPath,
      onDisconnected: host,
      onSetupStalled() {
        dispatch({ type: "stalled", linkId, allowRelay: relay });
      },
      onOpen(channel, info) {
        clearTimeout(connection.deadline);
        connection.pathDone = info.path.then(onPath);
        dispatch({ type: "channel-open", linkId });
        sendFile({
          channel,
          maxMessageSize: info.maxMessageSize,
          file,
          from: "",
          secret: recipient.secret,
          attempt,
          sha256,
          signal: connection.abort.signal,
          onAccepted: () => dispatch({ type: "accepted", linkId }),
          onProgress: (bytesSent) => dispatch({ type: "progress", linkId, bytesSent }),
        }).then(
          async (result) => {
            if (result.type === "receipt") {
              // Report the path before the socket closes, as the page does for a short transfer.
              await connection.pathDone;
              dispatch({ type: "receipt", linkId, match: result.match });
            } else if (result.type === "declined") {
              dispatch({ type: "declined", linkId });
            } else {
              dispatch({ type: "dropped", linkId });
            }
          },
          () => {
            if (!connection.abort.signal.aborted) {
              dispatch({ type: "dropped", linkId });
            }
          },
        );
      },
      onClose(reason, _detail, name) {
        // `_detail` can quote SDP: never print it.
        log(`${nameOf(linkId)}: the connection closed (${reason}${name ? `, ${name}` : ""}).`);
        if (reason === "connection-failed") {
          sendPath(linkId, connection, "failed");
        }
        if (reason === "outdated" || reason === "peer-outdated") {
          dispatch({
            type: "outdated",
            linkId,
            older: reason === "outdated" ? "sender" : "recipient",
          });
          return;
        }
        dispatch({ type: "dropped", linkId });
      },
    });
    for (const data of connection.early.splice(0)) {
      void connection.peer.handleRelay(data);
    }
  };

  const runEffect = (effect: SenderEffect) => {
    switch (effect.type) {
      case "start":
        void startConnection(effect.linkId, effect.attempt, effect.iceServers);
        break;
      case "restart":
        // node-datachannel can't restart ICE, so the peer ignores this (see rtc.ts).
        connections.get(effect.linkId)?.peer?.rejoined(effect.iceServers);
        break;
      case "close":
        closeConnection(effect.linkId);
        break;
      case "refuse":
        signaling.send({
          t: "refuse",
          link: effect.linkId,
          attempt: effect.attempt,
          reason: effect.reason,
        });
        break;
      case "host":
        host();
        break;
    }
  };

  function dispatch(action: SenderAction): void {
    const next = update(state, action);
    state = next.state;
    for (const effect of next.effects) {
      runEffect(effect);
    }
    options.onChange?.(state);
  }

  const onMessage = (message: ServerMessage) => {
    switch (message.t) {
      case "joined":
        dispatch({
          type: "joined",
          linkId: message.link,
          attempt: message.attempt,
          iceServers: message.iceServers,
          turn: message.turn,
          allowRelay: relay,
        });
        break;
      case "relay": {
        const connection = connections.get(message.link);
        if (!connection) {
          break;
        }
        if (connection.peer) {
          void connection.peer.handleRelay(message.data);
        } else {
          connection.early.push(message.data);
        }
        break;
      }
      case "left":
        dispatch({ type: "left", linkId: message.link });
        break;
      case "turn-up":
        dispatch({ type: "turn-up", linkId: message.link, attempt: message.attempt });
        break;
      case "error":
        log(`The server reported an error: ${message.code}.`);
        break;
      // TODO(FID-519): keep `resume` tokens and take the attempt back on a new socket (0033).
      default:
        break;
    }
  };

  signaling.subscribe(onMessage);
  // Said once per outage, not once per reconnect attempt.
  let lost = false;
  signaling.onOpen(() => {
    connected = true;
    if (lost) {
      lost = false;
      log("Reconnected to the server.");
    }
    host();
  });
  signaling.onClose((info) => {
    connected = false;
    if (!info.byClient) {
      if (!lost) {
        lost = true;
        log("Lost the server. Reconnecting…");
      }
      dispatch({ type: "server-lost" });
    }
  });

  return {
    file: { name: file.name, size: file.size },
    state: () => state,
    add(name) {
      const link = createLink(origin);
      dispatch({ type: "add", link, name });
      if (!findRecipient(state, link.linkId)) {
        return undefined;
      }
      host();
      return link.linkId;
    },
    remove(linkId) {
      const recipient = findRecipient(state, linkId);
      if (recipient && isActive(recipient)) {
        closeConnection(linkId);
      }
      dispatch({ type: "remove", linkId });
      host();
    },
    close() {
      hashing.abort();
      for (const linkId of [...connections.keys()]) {
        closeConnection(linkId);
      }
      signaling.close();
    },
  };
}
