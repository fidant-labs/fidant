// The command's sender: hosts any number of links on the signaling server and
// sends the file, or a secret text, over WebRTC to each browser that opens one, with the send page's
// own modules: the link, signal sealing and the peer (peer.ts), the frame
// protocol with its backpressure (send-file.ts) and the sender reducer
// (sender-state.ts). Only the wiring the page does in SendPage.tsx is repeated
// here, without its UI. The menu (menu.ts) and the send without it (send.ts) are views
// of this one controller.
//
// What the page does that this does not, yet (FID-519):
// - Relay: the command hosts as the page does with its relay box unticked, so
//   every attempt on a link without a grant starts direct, with STUN only and no
//   allocation. When one stalls (decision 0036) with a relay up, it reports the
//   path `failed`. If the run allows the relay, the reducer answers the ask at
//   once: the link gets a grant (`turnLinks`) until it is delivered, the waiting
//   attempt is refused with "turn" and the recipient's page joins again. If not,
//   the menu (`asks`) is asked, as the page's sender is: the attempt ends, and
//   the recipient waits with `ask` until the sender allows the relay for that
//   link (`allow`), which grants it the same way, or the recipient leaves.
//   Without the menu nobody can answer, so nobody is asked: the attempt runs
//   into its setup timeout, which refuses it. The page adds TURN to the stalled connection and restarts ICE
//   instead, which node-datachannel can't do, so here the new attempt's
//   connection, and every later one on that link, has the TURN servers from the
//   start.
// - Recovery after a drop (0031) is a new attempt, not an ICE restart, which
//   node-datachannel can't do either. Every join says so (`restarts: false`),
//   so a recipient that joins again once the channel opened has its attempt
//   ended and refused with "turn", and its page joins again as a new attempt.
//   A drop the command sees first, its own connection failing or closing after
//   the channel opened, does the same (`dropped` with `rejoin`). The new attempt
//   gets a new connection, and the recipient's ACCEPT names the offset it kept,
//   so the file continues from there (send-file.ts). The command never calls
//   the peer's `rejoined`, which would try the restart.
// - No safety number and no email: every link is a plain one.
//
// A dropped signaling socket is taken over as the page does (0033): the
// command keeps each link's resume token for its attempt in memory only, and
// never logs or prints it. `server-lost` leaves an armed recipient as it is,
// and the new socket sends `resume` for each before `host`, which waits for
// the answers. After the takeover the server may send `joined` for the same
// attempt, which the page answers with an ICE restart. Here, as for any join
// again once the channel opened, it ends the attempt with "turn", and the
// recipient's page joins again as a new attempt (FID-564).
//
// A secret text goes as the page sends one with its check off (FID-536): an
// in-memory File from textFile, whose size pads it to one chunk, a connection
// that can't carry the longest text in one chunk refused with `unsendable`
// before anything is sent, and `minChunkBytes` so sendFile refuses one too.
//
// Nothing here prints the file's content, the secret text or a key. The links
// carry their secrets; the views decide what to do with them (0061).

import { openAsBlob } from "node:fs";
import { basename } from "node:path";
import type { ConnectionPath, IceServer, ServerMessage } from "@fidant/protocol";
import { deriveSignalKey } from "@fidant/transfer/keys";
import { createLink } from "@fidant/transfer/link";
import { createSenderPeer, type OpenPath, type Peer } from "@fidant/transfer/peer";
import { sendFile } from "@fidant/transfer/send-file";
import {
  armedLinks,
  findRecipient,
  hostedLinks,
  initialSenderState,
  refusesRelay,
  SETUP_TIMEOUT_MS,
  type SenderAction,
  type SenderEffect,
  type SenderState,
  turnLinks,
  update,
} from "@fidant/transfer/sender-state";
import {
  connectSignaling,
  REHOST_AFTER_MS,
  type SignalingClient,
} from "@fidant/transfer/signaling-client";
import { MAX_TEXT_BYTES, textFile, textFitsOneChunk } from "@fidant/transfer/text-secret";
import { fileType } from "./file-type.ts";
import { hashBlob } from "./hash.ts";
import { NodeRTC } from "./rtc.ts";

/** What to send: the file at `path`, or a secret `text` (at most MAX_TEXT_LENGTH UTF-16 units, not empty). */
export type SenderInput = { path: string; text?: never } | { text: string; path?: never };

export type SenderOptions = SenderInput & {
  /** Like https://fidant.se. Links are built on it. */
  origin: string;
  /** Like wss://fidant.se/signal: the signaling server the origin's pages use (signaling.ts). */
  signalingUrl: string;
  /** Whether our relay may carry a transfer that can't connect directly. */
  relay?: boolean;
  /**
   * Whether a person can answer the ask to allow our relay for one link (the menu). Without it a
   * stall with the relay refused asks nobody and runs into the setup timeout.
   */
  asks?: boolean;
  /** The sender's own name, which META carries to every recipient; checked by fromProblem. */
  from?: string;
  /** Status lines for a person; never file content or keys. */
  log(line: string): void;
  /** Called after every change to the recipients. */
  onChange?(state: SenderState): void;
  /** For tests: the signaling client, the peer and the peer connection class. */
  connect?: (options: { url: string }) => SignalingClient;
  createPeer?: typeof createSenderPeer;
  rtc?: typeof RTCPeerConnection;
  /** For tests: how long an attempt may take to open. SETUP_TIMEOUT_MS without it. */
  setupTimeoutMs?: number;
  /** For tests: how long to wait before hosting again after `already-hosted`. REHOST_AFTER_MS without it. */
  rehostAfterMs?: number;
  /** For tests: how long close waits for the signaling socket to close. CLOSE_WAIT_MS without it. */
  closeWaitMs?: number;
};

/** The seams a test replaces: the signaling client, the peer, its connection class and the timeouts. */
export type SenderSeams = Pick<
  SenderOptions,
  "connect" | "createPeer" | "rtc" | "setupTimeoutMs" | "closeWaitMs"
>;

/**
 * How long close waits for the signaling socket to close. A command that exits before the
 * socket's 1000 close frame is out leaves the server a 1006, which keeps an armed attempt's
 * sender side held (0033). Node's WebSocket fires no close while the server never answers the
 * close frame, so the wait has this cap.
 */
export const CLOSE_WAIT_MS = 1000;

export type Sender = {
  readonly file: { name: string; size: number };
  state(): SenderState;
  /** Adds a recipient and hosts its link. Returns the link's ID, or undefined at the limit. */
  add(name: string): string | undefined;
  /** Stops a recipient's transfer and drops its link. */
  remove(linkId: string): void;
  /** Allows our relay for a link that asks for it; does nothing for one that doesn't ask. */
  allow(linkId: string): void;
  /**
   * Ends every connection and closes the signaling socket. Resolves once the socket has closed,
   * or after CLOSE_WAIT_MS if it hasn't, so a caller can exit after it. Never rejects. A second
   * call returns the same promise.
   */
  close(): Promise<void>;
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

/** True once there is a recipient and every one has the file. */
export function allDelivered(state: SenderState): boolean {
  return state.recipients.length > 0 && state.recipients.every((r) => r.status === "delivered");
}

const isTurn = (url: string) => url.startsWith("turn:") || url.startsWith("turns:");

/**
 * The peer connection class for one connection. peer.ts makes every
 * connection with STUN only and adds TURN after a stall by restarting ICE,
 * which node-datachannel can't do. The reducer gives a start effect TURN
 * servers only for a link with a grant, whose attempt exists because the
 * direct route failed, so that connection gets them from the start.
 */
function rtcFor(base: typeof RTCPeerConnection, iceServers: IceServer[]): typeof RTCPeerConnection {
  if (!iceServers.some((server) => server.urls.some(isTurn))) {
    return base;
  }
  const Base = base as unknown as new (config?: RTCConfiguration) => RTCPeerConnection;
  class WithRelay extends Base {
    constructor(config: RTCConfiguration = {}) {
      super({ ...config, iceServers });
    }
  }
  return Object.assign(WithRelay, {
    generateCertificate: base.generateCertificate,
  }) as unknown as typeof RTCPeerConnection;
}

async function fileAt(path: string): Promise<File> {
  const blob = await openAsBlob(path);
  const name = basename(path);
  // As a browser's File.type: guessed from the extension, "" when unknown.
  return new File([blob], name, { type: fileType(name) });
}

/** The page's in-memory File for a text. The caller checks the text first (secretProblem). */
function secretFile(text: string): File {
  const file = textFile(text);
  if (!file) {
    // Says nothing of the text itself.
    throw new Error("the secret is empty or too long");
  }
  return file;
}

export async function createSender(options: SenderOptions): Promise<Sender> {
  const { origin, log } = options;
  const relay = options.relay ?? false;
  const asks = options.asks ?? false;
  const text = options.text !== undefined;
  const file = text ? secretFile(options.text) : await fileAt(options.path);
  const hashing = new AbortController();
  // Hashes the same File that sendFile reads, so END carries the hash of the bytes sent.
  const sha256 = hashBlob(file, hashing.signal);
  // Rejections surface through sendFile; this keeps an early one from being unhandled.
  sha256.catch(() => {});

  let state = initialSenderState;
  const connections = new Map<string, Connection>();
  const connect = options.connect ?? connectSignaling;
  const createPeer = options.createPeer ?? createSenderPeer;
  const baseRtc = options.rtc ?? NodeRTC;
  const setupTimeoutMs = options.setupTimeoutMs ?? SETUP_TIMEOUT_MS;
  const rehostAfterMs = options.rehostAfterMs ?? REHOST_AFTER_MS;
  const closeWaitMs = options.closeWaitMs ?? CLOSE_WAIT_MS;
  const signaling = connect({ url: options.signalingUrl });
  let connected = false;
  // Whether a `host` with `turnLinks` went out on this socket, so a `bad-message` may be its refusal.
  let grantsSent = false;
  // The one pending re-host after `already-hosted`. Any `host` replaces it: its answer decides again.
  let rehost: ReturnType<typeof setTimeout> | undefined;
  let closing: Promise<void> | undefined;
  // Decision 0033: each link's unsent resume token and the attempt it is for, only in memory and
  // never logged or printed; and the links whose `resume` went out on this socket and wait for an answer.
  const tokens = new Map<string, { attempt: string; token: string }>();
  const resuming = new Set<string>();
  // Refusals with `turn` held back while `host` waits for the `resume` answers: each must reach the
  // server after the `host` that carries its grant (decision 0036).
  let heldTurnRefusals: { linkId: string; attempt: string }[] = [];

  const host = () => {
    // The last answer to a `resume` hosts, once the server said which links it gave back.
    if (resuming.size > 0) {
      return;
    }
    clearTimeout(rehost);
    rehost = undefined;
    if (!connected) {
      return;
    }
    const grants = turnLinks(state);
    const links = hostedLinks(state);
    // As the page's `host` with its relay box unticked, plus the links a stall granted.
    const sent = signaling.send({
      t: "host",
      links,
      turn: false,
      ...(grants.length > 0 && { turnLinks: grants }),
    });
    grantsSent ||= sent && grants.length > 0;
    const held = heldTurnRefusals;
    heldTurnRefusals = [];
    // A link that stopped being hosted meanwhile has no recipient left to refuse.
    for (const { linkId, attempt } of held.filter(({ linkId }) => links.includes(linkId))) {
      signaling.send({ t: "refuse", link: linkId, attempt, reason: "turn" });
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
    // A new attempt: the token was for the one before.
    tokens.delete(linkId);
    const connection: Connection = { abort: new AbortController(), early: [] };
    connections.set(linkId, connection);
    connection.deadline = setTimeout(() => {
      if (connections.get(linkId) === connection) {
        sendPath(linkId, connection, "failed");
        log(`${nameOf(linkId)}: the connection did not open in time.`);
        dispatch({ type: "timeout", linkId });
      }
    }, setupTimeoutMs);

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
    connection.peer = createPeer({
      signaling,
      linkId,
      attempt,
      signalKey,
      iceServers,
      check: false,
      rtc: rtcFor(baseRtc, iceServers),
      onPath,
      // Only for the link's current connection: a replaced one has nothing left to recover.
      onDisconnected: () => {
        if (connections.get(linkId) === connection) {
          host();
        }
      },
      onSetupStalled() {
        if (connections.get(linkId) !== connection) {
          return;
        }
        // With the relay allowed, or the menu there to be asked, the stall ends this attempt,
        // so the direct route has failed: say so now, as the page does. Refused without the
        // menu, the attempt keeps trying until its setup timeout, which reports `failed` if
        // nothing connects; a late direct open reports its real path instead.
        const latest = findRecipient(state, linkId);
        if (
          (relay || asks) &&
          latest?.status === "connecting" &&
          latest.turn === false &&
          latest.turnUp
        ) {
          sendPath(linkId, connection, "failed");
        }
        // With the relay allowed this grants it and refuses the attempt with "turn", so the
        // recipient's page joins again. Refused, the menu is asked (`allow` answers it); without
        // the menu nobody can answer, so there is no ask: the attempt runs into its setup timeout
        // above (`noAsk`).
        dispatch({
          type: "stalled",
          linkId,
          allowRelay: relay,
          ...(!asks && { noAsk: true }),
        });
      },
      onOpen(channel, info) {
        clearTimeout(connection.deadline);
        const pathDone = info.path.then(onPath);
        connection.pathDone = pathDone;
        // As the page with its check off: judged by the longest text, so a refusal says
        // nothing about this text's length, and nothing is sent, not even INIT.
        if (text && !textFitsOneChunk(info.maxMessageSize)) {
          // Report the path first, as for a receipt: without the menu the run closes the
          // signaling socket right after this refusal, which would cut the `path` message off.
          // Only while this connection is still the link's: a join again can have started a new
          // attempt by the time the path is read, and `unsendable` names no attempt.
          void pathDone.then(() => {
            if (connections.get(linkId) === connection) {
              dispatch({ type: "unsendable", linkId });
            }
          });
          return;
        }
        dispatch({ type: "channel-open", linkId });
        sendFile({
          channel,
          maxMessageSize: info.maxMessageSize,
          file,
          from: options.from ?? "",
          secret: recipient.secret,
          attempt,
          sha256,
          signal: connection.abort.signal,
          ...(text && { minChunkBytes: MAX_TEXT_BYTES }),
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
            } else if (result.type === "too-small") {
              await connection.pathDone;
              if (connections.get(linkId) === connection) {
                dispatch({ type: "unsendable", linkId });
              }
            } else {
              dispatch({ type: "dropped", linkId });
            }
          },
          () => {
            if (!connection.abort.signal.aborted) {
              // A lost channel (it is closing or closed by the time its close event rejects the
              // send) asks the recipient's page to join again as a new attempt, as the page would
              // restart ICE. A protocol failure on an open channel, such as a bad ACCEPT offset,
              // would only repeat on a new attempt: it ends as a plain drop, whose `close` effect
              // closes the peer, which then reports no onClose.
              const lost = channel.readyState !== "open";
              dispatch(
                lost ? { type: "dropped", linkId, rejoin: true } : { type: "dropped", linkId },
              );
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
        // Once the channel opened, the reducer asks the recipient's page to join again as a new
        // attempt; before, the attempt ends as a drop.
        dispatch({ type: "dropped", linkId, rejoin: true });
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
        // Only while connecting, where the peer would ignore it: with `restarts: false` a join
        // again after the channel opened ends the attempt instead. node-datachannel can't
        // restart ICE (rtc.ts), so the peer's `rejoined` is never called.
        break;
      case "close":
        closeConnection(effect.linkId);
        break;
      case "refuse":
        if (effect.reason === "turn" && resuming.size > 0) {
          heldTurnRefusals.push({ linkId: effect.linkId, attempt: effect.attempt });
          break;
        }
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

  const hosting = (s: SenderState) => `${hostedLinks(s)} ${turnLinks(s)}`;

  function dispatch(action: SenderAction): void {
    const hosted = hosting(state);
    const next = update(state, action);
    state = next.state;
    for (const effect of next.effects) {
      runEffect(effect);
    }
    // Adding, removing and a delivery (which ends a grant) change what to host. A `host` effect already sent it.
    if (hosting(state) !== hosted && !next.effects.some((e) => e.type === "host")) {
      host();
    }
    options.onChange?.(state);
  }

  const onMessage = (message: ServerMessage) => {
    // Once close() has started, nothing from the server counts. Node's WebSocket already drops
    // frames after close(); this doesn't rely on that, so whatever client `connect` returns, a late
    // `resume` can't put a token back in memory, nor a late `joined` start or refuse a connection.
    if (closing) {
      return;
    }
    switch (message.t) {
      case "joined":
        dispatch({
          type: "joined",
          linkId: message.link,
          attempt: message.attempt,
          iceServers: message.iceServers,
          turn: message.turn,
          // As the page with its box unticked: only a grant lets a join have TURN.
          // The run's choice answers the ask at a stall instead.
          allowRelay: false,
          // node-datachannel can't restart ICE: a join again once the channel opened ends
          // the attempt and asks the recipient's page to join again as a new attempt.
          restarts: false,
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
        // After a reconnect the server may not have noticed the old socket close yet, and holds
        // its links for up to about a minute: host again, as the page does, until it lets go.
        if (message.code === "already-hosted") {
          clearTimeout(rehost);
          rehost = setTimeout(host, rehostAfterMs);
        }
        // A server from before 0036 refuses `turnLinks` and closes the socket. Drop the
        // grants, so the reconnect hosts the links without them (FID-449).
        if (message.code === "bad-message" && grantsSent) {
          dispatch({ type: "grants-refused" });
        }
        break;
      case "resume": {
        const linkId = message.link;
        const answered = resuming.has(linkId);
        if (message.token !== undefined) {
          // A token for the attempt in progress: from its arming, or the answer to our `resume`.
          if (findRecipient(state, linkId)?.attempt === message.attempt) {
            tokens.set(linkId, { attempt: message.attempt, token: message.token });
          }
        } else if (answered) {
          // The link still counts as waiting, so the reducer's change hosts nothing yet, and
          // the `host` below leaves out the link it unbound.
          dispatch({ type: "resume-refused", linkId });
        }
        if (answered) {
          resuming.delete(linkId);
          if (resuming.size === 0) {
            host();
          }
        }
        break;
      }
      default:
        break;
    }
  };

  signaling.subscribe(onMessage);
  // Said once per outage, not once per reconnect attempt.
  let lost = false;
  signaling.onOpen(() => {
    connected = true;
    grantsSent = false;
    if (lost) {
      lost = false;
      log("Reconnected to the server.");
    }
    // Take back each held attempt before `host`, which then names its link on this socket too.
    const armed = armedLinks(state, tokens);
    for (const [linkId, { attempt, token }] of [...tokens]) {
      tokens.delete(linkId);
      if (armed.includes(linkId) && signaling.send({ t: "resume", link: linkId, attempt, token })) {
        resuming.add(linkId);
      }
    }
    host();
  });
  signaling.onClose((info) => {
    connected = false;
    if (info.byClient) {
      return;
    }
    if (!lost) {
      lost = true;
      log("Lost the server. Reconnecting…");
    }
    // A `resume` this socket never answered may have been refused: the token is spent either way.
    const unanswered = [...resuming];
    resuming.clear();
    // The server unbound those recipients with the socket, so there is nothing left to refuse.
    heldTurnRefusals = [];
    for (const linkId of unanswered) {
      dispatch({ type: "resume-refused", linkId });
    }
    // The server forgot these joins with the socket, except the attempts it holds for a takeover;
    // the other recipients will join again.
    dispatch({ type: "server-lost", armed: armedLinks(state, tokens) });
  });

  return {
    file: { name: file.name, size: file.size },
    state: () => state,
    add(name) {
      const link = createLink(origin);
      // Hosts the new link: dispatch hosts on any change to the hosted links.
      dispatch({ type: "add", link, name });
      return findRecipient(state, link.linkId) ? link.linkId : undefined;
    },
    remove(linkId) {
      // The reducer closes an active recipient's connection, and dispatch hosts the rest.
      dispatch({ type: "remove", linkId });
    },
    allow(linkId) {
      // The reducer grants the asking link, hosts it with `turnLinks` and refuses the waiting
      // attempt with "turn", so the recipient's page joins again with the relay.
      dispatch({ type: "allow", linkId });
    },
    close() {
      if (closing) {
        return closing;
      }
      clearTimeout(rehost);
      rehost = undefined;
      tokens.clear();
      resuming.clear();
      heldTurnRefusals = [];
      hashing.abort();
      for (const linkId of [...connections.keys()]) {
        closeConnection(linkId);
      }
      const socketClosed = signaling.close();
      closing = new Promise<void>((resolve) => {
        // Not unref'd: it is what keeps the process alive until the close frame is out.
        const cap = setTimeout(resolve, closeWaitMs);
        const done = () => {
          clearTimeout(cap);
          resolve();
        };
        socketClosed.then(done, done);
      });
      return closing;
    },
  };
}
