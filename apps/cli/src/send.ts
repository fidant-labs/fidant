// fidant send: this process is the sender. It makes one plain link, hosts it on
// the signaling server and sends the file over WebRTC to the browser that opens
// the link, with the send page's own modules: the link, signal sealing and the
// peer (peer.ts), the frame protocol with its backpressure (send-file.ts) and the
// sender reducer (sender-state.ts). Only the wiring the page does in
// SendPage.tsx is repeated here, for one recipient and without its UI.
//
// Spike (FID-519). What the page does that this does not, yet:
// - No relay: hosts with `turn: false` and no `turnLinks`, and a stalled
//   attempt is only reported. node-datachannel's polyfill also can't restart
//   ICE, so neither the relay fallback nor a recovery after a drop (0031) runs.
// - No `resume` (0033): a dropped signaling socket ends the attempt in progress,
//   as `server-lost` does on a page without tokens.
// - No safety number and no email: the link is a plain one.
// - One recipient, and the link is printed: whoever runs this sees its secret
//   (FID-516).
//
// Nothing here prints the file's content, its name beyond what the user typed,
// or a key, other than the link itself.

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
  refusesRelay,
  SETUP_TIMEOUT_MS,
  type SenderAction,
  type SenderEffect,
  update,
} from "../../web/src/lib/sender-state.ts";
import { connectSignaling } from "../../web/src/lib/signaling-client.ts";
import { NodeRTC } from "./rtc.ts";

export type SendOutcome = "delivered" | "declined" | "mismatch" | "failed";

export type SendOptions = {
  path: string;
  /** Like https://fidant.se. The link is built on it. */
  origin: string;
  /** Defaults to wss://<origin's host>/signal. */
  signalingUrl?: string;
  /** Called once with the recipient's link, which carries its secret. */
  onLink(url: string): void;
  /** Status lines for a person; never file content or keys. */
  log(line: string): void;
  /** File bytes the recipient has taken so far, out of `size`. */
  onProgress?(sent: number, size: number): void;
  signal?: AbortSignal;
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

/** Sends the file at `path` to the first browser that opens the printed link. */
export async function send(options: SendOptions): Promise<SendOutcome> {
  const { path, origin, log } = options;
  const blob = await openAsBlob(path);
  const file = new File([blob], basename(path));
  const hashing = new AbortController();
  const sha256 = hashFile(file, hashing.signal);
  // Rejections surface through sendFile; this keeps an early one from being unhandled.
  sha256.catch(() => {});

  const link = createLink(origin);
  let state = update(initialSenderState, { type: "add", link, name: "" }).state;
  const connections = new Map<string, Connection>();
  const signaling = connectSignaling({ url: options.signalingUrl ?? signalingUrlFor(origin) });

  let finish: (outcome: SendOutcome) => void = () => {};
  const finished = new Promise<SendOutcome>((resolve) => {
    finish = resolve;
  });

  const host = () => {
    signaling.send({ t: "host", links: hostedLinks(state), turn: false });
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

  const startConnection = async (linkId: string, attempt: string, iceServers: IceServer[]) => {
    const recipient = findRecipient(state, linkId);
    if (!recipient) {
      return;
    }
    closeConnection(linkId);
    const connection: Connection = { abort: new AbortController(), early: [] };
    connections.set(linkId, connection);
    log("A recipient opened the link. Connecting…");
    connection.deadline = setTimeout(() => {
      if (connections.get(linkId) === connection) {
        sendPath(linkId, connection, "failed");
        log("The connection did not open in time.");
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
    connection.peer = createSenderPeer({
      signaling,
      linkId,
      attempt,
      signalKey,
      iceServers,
      check: false,
      rtc: NodeRTC,
      onPath,
      onDisconnected: host,
      onSetupStalled() {
        // TODO(FID-519): no relay fallback yet; the attempt runs into its deadline.
        log("No direct route yet. The relay is not supported by this command.");
        dispatch({ type: "stalled", linkId, allowRelay: false });
      },
      onOpen(channel, info) {
        clearTimeout(connection.deadline);
        connection.pathDone = info.path.then((path) => {
          log(`Connected (${path}).`);
          onPath(path);
        });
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
          onAccepted: () => {
            log("The recipient accepted. Sending…");
            dispatch({ type: "accepted", linkId });
          },
          onProgress: (bytesSent) => {
            options.onProgress?.(bytesSent, file.size);
            dispatch({ type: "progress", linkId, bytesSent });
          },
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
              log("The transfer stopped.");
              dispatch({ type: "dropped", linkId });
            }
          },
        );
      },
      onClose(reason, _detail, name) {
        // `_detail` can quote SDP: never print it.
        log(`The connection closed: ${reason}${name ? ` (${name})` : ""}.`);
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
    const recipient = findRecipient(state, link.linkId);
    if (recipient?.status === "delivered") {
      finish("delivered");
    } else if (recipient?.status === "declined") {
      finish("declined");
    } else if (recipient?.status === "failed") {
      finish(action.type === "receipt" ? "mismatch" : "failed");
    }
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
          allowRelay: false,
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
  signaling.onOpen(host);
  signaling.onClose((info) => {
    if (!info.byClient) {
      log("Lost the server. Reconnecting…");
      dispatch({ type: "server-lost" });
    }
  });
  const onAbort = () => finish("failed");
  options.signal?.addEventListener("abort", onAbort, { once: true });

  options.onLink(link.url);
  try {
    return await finished;
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    hashing.abort();
    for (const linkId of [...connections.keys()]) {
      closeConnection(linkId);
    }
    signaling.close();
  }
}
