// A typed wrapper over the /signal WebSocket.
//
// Outgoing messages are ClientMessages serialised as JSON. Incoming text
// frames are parsed with parseServerMessage; anything invalid (bad JSON,
// unknown shape, binary frames) is dropped and reported with a warning that
// never includes the frame's content.
//
// When the socket closes, or a connection attempt fails, onClose listeners
// learn why and the client opens a new socket after retryDelay, until close()
// is called. The wait grows with each socket that failed or closed within
// STABLE_MS of opening, and resets after one that stayed open longer. A close
// with SERVICE_RESTART (the server is stopping), or with 1012, which older
// servers send instead, resets it too and reconnects at once, since the
// restart is no fault of this client.
// Listeners stay registered across reconnects. onOpen fires on every open:
// the page re-sends host/join there, since it knows them and this wrapper
// does not.

import {
  type ClientMessage,
  type JoinedMessage,
  parseServerMessage,
  RETRY_MAX_MS,
  SERVICE_RESTART,
  type ServerMessage,
} from "@fidant/protocol";

export type SignalingClose = {
  /** WebSocket close code (1006 when the connection dropped). */
  code: number;
  /** True if close() was called on this client. */
  byClient: boolean;
};

export type SignalingClient = {
  /** Sends a message. Returns false (and sends nothing) if the socket is not open. */
  send(message: ClientMessage): boolean;
  /** Calls the listener for every valid server message. Returns an unsubscribe function. */
  subscribe(listener: (message: ServerMessage) => void): () => void;
  /** Calls the listener every time a socket opens. Returns an unsubscribe function. */
  onOpen(listener: () => void): () => void;
  /** Calls the listener every time a socket closes, including a failed attempt. Returns an unsubscribe function. */
  onClose(listener: (info: SignalingClose) => void): () => void;
  /**
   * Closes the socket with 1000 and stops reconnecting. Resolves once the live socket's close
   * (or error) event has run, and at once when no socket is open, as during a retry wait. Never
   * rejects. A second call returns the same promise. Node's WebSocket (undici) fires no close
   * while the server never answers the close frame, so a caller that must end brings its own cap.
   */
  close(): Promise<void>;
};

/**
 * How long a sender waits before hosting again after `already-hosted`: after a socket drop
 * with no close frame the server can hold a link of the old socket until it notices (up to about
 * a minute), one whose attempt only a resume token takes back or, on a server from before 0215,
 * any of them, so the sender asks again until it has them all.
 */
export const REHOST_AFTER_MS = 5000;

/** A message as an observer sees it: one the client sent or one it received. */
export type SignalMessage = ["sent", ClientMessage] | ["received", ServerMessage];

const RETRY_BASE_MS = 1000;
// A socket that stayed open this long was healthy; a faster close counts as a failure.
const STABLE_MS = 10_000;

/** A random wait up to min(30 s, 1 s × 2^failures), so clients don't reconnect in step. */
export function retryDelay(failures: number, random = Math.random): number {
  return random() * Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** failures);
}

export type SignalingOptions = {
  /** Like wss://fidant.se/signal. The web client's default is defaultSignalingUrl in its signaling-list.ts. */
  url: string;
  /**
   * Called with each message sent, and each valid message received before the subscribers see
   * it. For in-page observers such as the trace log only: the messages carry link IDs and tokens.
   */
  onMessage?: (...args: SignalMessage) => void;
  /**
   * The only relay and STUN URLs taken from `joined`, exactly as the pages name them (0167, 0185).
   * Without a list, as on a local stack, every one is taken.
   */
  relayUrls: readonly string[] | undefined;
};

const isStun = (url: string) => url.startsWith("stun:");

/** `joined` without the servers the pages don't name. A list with no stun: URL takes any (0185). */
function onlyNamed(joined: JoinedMessage, named: readonly string[]): JoinedMessage {
  const anyStun = !named.some(isStun);
  const iceServers = joined.iceServers
    .map((server) => ({
      ...server,
      urls: server.urls.filter((url) => named.includes(url) || (anyStun && isStun(url))),
    }))
    .filter((server) => server.urls.length > 0);
  const turn = joined.turn && iceServers.some(({ urls }) => !urls.every(isStun));
  return { ...joined, iceServers, turn };
}

export function connectSignaling({ url, onMessage, relayUrls }: SignalingOptions): SignalingClient {
  const messageListeners = new Set<(message: ServerMessage) => void>();
  const openListeners = new Set<() => void>();
  const closeListeners = new Set<(info: SignalingClose) => void>();
  let closedByClient = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let closing: Promise<void> | undefined;
  let closed: (() => void) | undefined;

  const clearListeners = () => {
    messageListeners.clear();
    openListeners.clear();
    closeListeners.clear();
  };

  const open = (): WebSocket | undefined => {
    let openedAt: number | undefined;
    let ended = false;
    const end = (code: number) => {
      if (ended) {
        return;
      }
      ended = true;
      socket = undefined;
      const info: SignalingClose = { code, byClient: closedByClient };
      try {
        for (const listener of [...closeListeners]) {
          listener(info);
        }
      } finally {
        // Even when a listener throws, close()'s promise resolves: a caller awaiting it must not hang.
        if (closedByClient) {
          clearListeners();
          closed?.();
        }
      }
      if (closedByClient) {
        return;
      }
      const restart = code === SERVICE_RESTART || code === 1012;
      if (restart || (openedAt !== undefined && Date.now() - openedAt >= STABLE_MS)) {
        failures = 0;
      } else {
        failures++;
      }
      retry = setTimeout(
        () => {
          socket = open();
        },
        restart ? 0 : retryDelay(failures),
      );
    };

    let next: WebSocket;
    try {
      // Firefox and WebKit throw here when a CSP blocks the URL, before the page has its listeners.
      next = new WebSocket(url);
    } catch {
      retry = setTimeout(() => end(1006), 0);
      return undefined;
    }

    next.addEventListener("open", () => {
      openedAt = Date.now();
      for (const listener of [...openListeners]) {
        listener();
      }
    });

    next.addEventListener("message", (event: MessageEvent) => {
      const parsed = typeof event.data === "string" ? parseServerMessage(event.data) : undefined;
      const message = parsed?.t === "joined" && relayUrls ? onlyNamed(parsed, relayUrls) : parsed;
      if (!message) {
        console.warn("fidant: ignored an invalid signaling message");
        return;
      }
      onMessage?.("received", message);
      for (const listener of [...messageListeners]) {
        listener(message);
      }
    });

    // Once per socket: Chromium reports a CSP block with error and no close.
    next.addEventListener("error", () => end(1006));
    next.addEventListener("close", (event: CloseEvent) => end(event.code));

    return next;
  };

  let socket: WebSocket | undefined = open();

  return {
    send(message) {
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return false;
      }
      socket.send(JSON.stringify(message));
      onMessage?.("sent", message);
      return true;
    },
    subscribe(listener) {
      messageListeners.add(listener);
      return () => {
        messageListeners.delete(listener);
      };
    },
    onOpen(listener) {
      openListeners.add(listener);
      return () => {
        openListeners.delete(listener);
      };
    },
    onClose(listener) {
      closeListeners.add(listener);
      return () => {
        closeListeners.delete(listener);
      };
    },
    close() {
      if (closing) {
        return closing;
      }
      closedByClient = true;
      clearTimeout(retry);
      if (!socket || socket.readyState === WebSocket.CLOSED) {
        // No live socket, or one that already failed: a late error or close event reports nothing.
        clearListeners();
        closing = Promise.resolve();
      } else {
        closing = new Promise((resolve) => {
          closed = resolve;
        });
        socket.close(1000);
      }
      return closing;
    },
  };
}
