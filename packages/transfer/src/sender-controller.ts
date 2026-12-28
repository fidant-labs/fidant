// The sender's wiring, shared by the senders: it hosts any number of links on a signaling
// client and sends the payload, a file or a secret text, over WebRTC to each recipient that
// opens one. It runs the sender reducer (sender-state.ts) and carries out its effects: it
// starts and closes each attempt's peer (peer.ts), sends the payload over its channel
// (send-file.ts), and sends `host`, `refuse`, `path` and `resume` on the signaling socket. It
// turns the server's messages and the socket's opening and closing into reducer actions, takes
// a dropped socket's armed attempts back (0033), and hosts again after `already-hosted`. Every
// `host` carries `owner`, its own random secret, with which the server gives a new socket the links
// that the old one still holds (0215).
//
// The caller owns everything else: it reads the payload (the file, its hash and the sender's
// name) and hands it over through `payload()`, which is read once a channel opens; it connects
// the signaling client and passes it in; it passes the peer connection class (`rtc`) and may
// wrap `createPeer`; and it shows what happens, from `onChange` and `onEvent`. It owns its own
// links' presentation and closes nothing but through `close()` and `closeConnections()`.
// A request's sender (a link added with `request`) passes `onForm` instead, which gets the
// requester's FORM fields and resolves with what answers them (decision 0107).
//
// What the controller does differs only where the sender asks for it:
// - `relay`: "refused" hosts as the page with its relay box unticked; "on-stall" also answers
//   the ask at a stall at once, with a grant for that link; "allowed" hosts with `turn` from
//   the start, as the page with its box ticked.
// - `asks`: whether a person can answer the ask to allow the relay for one link. Without it,
//   a stall with the relay refused asks nobody and runs into the setup timeout.
// - `capabilities`: "restarts" says the sender's peer can restart ICE, so the reducer's
//   `restart` effect calls the peer's `rejoined`, and a drop is a plain `dropped`. Without it
//   (the CLI, whose node-datachannel can't restart ICE) every join says
//   `restarts: false`, a drop the sender sees first asks the recipient's page to join again as
//   a new attempt (`dropped` with `rejoin`), and `rejoined` is never called. "check" lets `add`
//   ask for the safety number: the controller reports it (`check-number`) and the transfer
//   waits for both people to confirm it. "email" lets `add` ask the server to email a link,
//   and reports the server's `hello` (`hello`). "reset" lets `reset` clear the list.
//   "outdated-refusal" refuses the joiner of an attempt that ended on another frame version
//   with "drop" at its join deadline, while its link is still hosted.
//
// Seams: `createPeer`, `rtc`, `setupTimeoutMs` and `rehostAfterMs`. Browser-neutral: no Node
// module and no DOM-only global.
//
// Nothing here logs or emits the payload, a file name, the secret text or a key. Events carry
// link IDs, paths, reasons, server error codes and a check's safety number only, which the
// caller shows and never sends or logs; resume tokens and `owner` stay in memory. An emailed link's secret
// and address go only in its `email` message (decision 0012).

import type {
  ClientMessage,
  ConnectionPath,
  EmailMessage,
  IceServer,
  RefuseReason,
  ServerMessage,
} from "@fidant/protocol";
import { type Field, UnknownFieldKindError } from "./form.ts";
import { deriveSignalKey } from "./keys.ts";
import { createLink, createLinkId } from "./link.ts";
import { createSenderPeer, type OpenPath, type Peer, type PeerCloseReason } from "./peer.ts";
import { type RequestTarget, sendJobKey } from "./request.ts";
import { type FileSource, type SendPayload, sendFile } from "./send-file.ts";
import {
  armedLinks,
  CHECK_ATTEMPTS,
  CHECK_TIMEOUT_MS,
  findRecipient,
  hostedLinks,
  initialSenderState,
  isActive,
  refusesRelay,
  SETUP_TIMEOUT_MS,
  type SenderAction,
  type SenderEffect,
  type SenderState,
  tookDetour,
  turnLinks,
  update,
} from "./sender-state.ts";
import { REHOST_AFTER_MS, type SignalingClient } from "./signaling-client.ts";
import { textFitsOneChunk } from "./text-secret.ts";

/** The longest a delivery waits for its route once its receipt is in: the first read can try again a second later. */
export const RECEIPT_PATH_MS = 3000;

/** What a sender can do beyond the basic transfer. */
export const ALL_CAPABILITIES = [
  "restarts",
  "check",
  "email",
  "reset",
  "outdated-refusal",
] as const;
export type Capability = (typeof ALL_CAPABILITIES)[number];

// What each sender action and message needs, for the parity check (apps/cli/src/parity.test.ts):
// null for what every sender does through this controller, or the capability a sender needs
// before it dispatches or sends it. The `satisfies` makes a new action or client message pick one.

/** The capability each sender action needs, or null when the controller dispatches it for every sender. */
export const ACTION_CAPABILITY = {
  add: null,
  remove: null,
  reset: "reset",
  joined: null,
  "channel-open": null,
  checked: "check",
  "check-differs": "check",
  accepted: null,
  progress: null,
  "end-sent": null,
  "receipt-in": null,
  receipt: null,
  dropped: null,
  timeout: null,
  left: null,
  "server-lost": null,
  "file-lost": null,
  "resume-refused": null,
  "turn-up": null,
  stalled: null,
  allow: null,
  "grants-refused": null,
  declined: null,
  unsendable: null,
  closed: null,
  "used-up": null,
  outdated: null,
  path: null,
  email: "email",
} as const satisfies Record<SenderAction["type"], Capability | null>;

/** The messages only a recipient sends. */
type RecipientMessage = "join" | "gate" | "send-code" | "code";

/** The capability each message a sender sends needs, or null when the controller sends it for every sender. */
export const MESSAGE_CAPABILITY = {
  host: null,
  relay: null,
  refuse: null,
  path: null,
  resume: null,
  email: "email",
} as const satisfies Record<Exclude<ClientMessage["t"], RecipientMessage>, Capability | null>;

/** Whether our relay may carry a transfer: never, only once the direct route stalled, or from the start. */
export type RelayPolicy = "refused" | "on-stall" | "allowed";

/**
 * What the recipients get: the file, a promise of its SHA-256, and the sender's own name for META.
 * A secret text sets `minChunkBytes: MAX_TEXT_BYTES`, so it goes in one chunk or not at all.
 */
export type SenderPayload = {
  file: FileSource;
  sha256: Promise<Uint8Array>;
  from: string;
  minChunkBytes?: number;
};

/**
 * What happened, for a caller that shows it. Never a key, a token, a file name or content. A
 * `check-number` is derived from both sides' certificates: show it, never send it. Never log it,
 * except that the CLI prints a request's number on stderr (0120, 0127).
 */
export type SenderEvent =
  | { type: "socket-open" }
  | { type: "socket-closed"; code: number; byClient: boolean }
  /** `name` is the error's name; the peer's detail can quote SDP and is never passed on. */
  | { type: "peer-closed"; linkId: string; reason: PeerCloseReason; name?: string }
  /**
   * Every read of an open connection's path, also after a recovery, undefined when unknown; never a
   * relay path the sender refused, unless the receipt was already in. What to show of the transfer
   * is the recipient's `path` instead.
   */
  | { type: "path"; linkId: string; path: OpenPath | undefined }
  /** The link's connection added our relay after a stall. */
  | { type: "relay-added"; linkId: string }
  /** The link's signal key couldn't be derived, so its attempt ends as a drop with no peer made. */
  | { type: "signal-key-failed"; linkId: string }
  /** The controller closed the link's connection itself, which then reports no `peer-closed`. */
  | { type: "connection-closed"; linkId: string }
  | { type: "timeout"; linkId: string }
  | { type: "server-error"; code: string }
  /**
   * The safety number of a check link's current connection, for both people to compare, or of a
   * request link's once its FORM has decrypted on that connection. `onForm`'s `check` says whether
   * the form asks to show it (0120).
   */
  | { type: "check-number"; linkId: string; number: string }
  /** In its place on a request link once CHECK_ATTEMPTS offers went out before this connection's (0228). */
  | { type: "number-withheld"; linkId: string }
  /** With "email": whether this server can email links, from its `hello`. */
  | { type: "hello"; mail: boolean };

/** The safety number of the request connection that a FORM came on. */
export type FormCheck = {
  /** FORM asks the sender to show it (0120). */
  asked: boolean;
  /**
   * Resolves with the number that `confirm` said matches, at once if it did on an earlier connection
   * of the link (0127 point 5). Until then it calls `ask` with this connection's number and stays pending.
   */
  matched(ask?: (number: string) => void): Promise<string>;
};

export type SenderControllerOptions = {
  /** The connected signaling client. The controller subscribes to it at once and closes it in close(). */
  signaling: SignalingClient;
  /** Like https://fidant.se. Links are built on it. */
  origin: string;
  /** The payload, read when a channel opens. Without one the attempt ends as a drop. */
  payload(): SenderPayload | undefined;
  /**
   * For a request link (`add` with `request`): called with the requester's FORM fields,
   * whether the request is a group's (0108) and the requester's unverified name, "" without one
   * (0145), once they arrive on each attempt, in place of `payload()`, and resolves with
   * what answers them, for a sender who compares the safety number only after `check.matched()`
   * (0127). A text answer sets `minChunkBytes: MAX_TEXT_BYTES` itself.
   * `signal` aborts when the attempt ends. A FORM with a field kind this release doesn't know fails the recipient with
   * SENDER_OUTDATED. Without it a request link is sent `payload()` as any other.
   */
  onForm?(
    linkId: string,
    fields: Field[],
    signal: AbortSignal,
    group: boolean,
    from: string,
    check: FormCheck,
  ): Promise<SendPayload>;
  relay: RelayPolicy;
  asks: boolean;
  capabilities: readonly Capability[];
  /** The peer connection class each peer makes its connection with. */
  rtc?: typeof RTCPeerConnection;
  createPeer?: typeof createSenderPeer;
  /** How long an attempt may take to open. SETUP_TIMEOUT_MS without it. */
  setupTimeoutMs?: number;
  /** How long to wait before hosting again after `already-hosted`. REHOST_AFTER_MS without it. */
  rehostAfterMs?: number;
  /** Called after every change to the recipients. */
  onChange?(state: SenderState, action: SenderAction, previous: SenderState): void;
  onEvent?(event: SenderEvent): void;
};

export type SenderController = {
  state(): SenderState;
  /**
   * Adds a recipient and hosts its link. Returns the link's ID, or undefined at the limit.
   * `check` asks for the safety number, and needs the "check" capability. `email` asks the
   * server to email the link to `to`, and needs the "email" capability. With `request`, the
   * sender submits to a request link (request.ts): it hosts the request's link and sends the
   * job's key first on each new attempt. `relay` keeps the yes the sender gave to our relay for
   * this link before the page let go of it (0108 point 5).
   */
  add(
    name: string,
    options?: {
      check?: boolean;
      email?: { to: string; from: string; lang: EmailMessage["lang"] };
      request?: Pick<RequestTarget, "link" | "jobKey">;
      relay?: boolean;
    },
  ): string | undefined;
  /** Stops a recipient's transfer and drops its link. */
  remove(linkId: string): void;
  /** Whether a request link had CHECK_ATTEMPTS offers and neither a match nor a taken answer, so adding it again adds it locked. */
  usedUp(linkId: string): boolean;
  /** Allows our relay for a link that asks for it; does nothing for one that doesn't ask. */
  allow(linkId: string): void;
  /**
   * Allows our relay for every link from now on, answering every open ask, or refuses it again,
   * as the page's relay box. Hosts with the new setting.
   */
  setRelay(allowed: boolean): void;
  /**
   * Clears the list, closing every active connection, and goes on with `relay`, or the relay it was
   * made with: an emptied list that was hosted is hosted empty with it. Needs "reset".
   */
  reset(relay?: RelayPolicy): void;
  /**
   * The sender's file can't be read any more: every link that hasn't got it fails and is no longer
   * hosted.
   */
  fileLost(): void;
  /** Ends every connection but keeps the signaling client open, as the page does before the back-forward cache. */
  closeConnections(): void;
  /**
   * The sender's own verdict on `number`, the safety number they compared; does nothing without an
   * open check, or when the link's current connection reported another number or none yet. On a
   * request link only a match does anything: the answer waits on (0127 point 4).
   */
  confirm(linkId: string, matches: boolean, number: string): void;
  /**
   * Ends every connection, forgets every resume token and closes the signaling client. Resolves
   * when the client's close does, which may never happen: a caller that waits caps the wait.
   * Nothing from the server counts after it. A second call returns the same promise.
   */
  close(): Promise<void>;
};

type Connection = {
  abort: AbortController;
  peer?: Peer;
  /** Relay data that came before the peer existed. */
  early: string[];
  /** Settles once the peer has handled the last relay data it was given. */
  relayed?: Promise<void>;
  /** A `left` waiting for `relayed`; a `joined` for the link applies it first. */
  pendingLeft?: () => void;
  /** Fires `timeout` if the data channel has not opened in time, and later the check deadline. */
  deadline?: ReturnType<typeof setTimeout>;
  /** While a safety number waits for it: the sender's own verdict, from `confirm`. */
  confirm?: (matches: boolean) => void;
  /** The number reported for this connection, the only one `confirm` takes. */
  number?: string;
  /** What the sender said about the safety number, once they said it. */
  said?: boolean;
  pathSent?: boolean;
  /** Resolves once the path was read and reported, so the socket can close after it. */
  pathDone?: Promise<void>;
};

export function createSenderController(options: SenderControllerOptions): SenderController {
  const { signaling, origin, asks } = options;
  let relay = options.relay;
  const restarts = options.capabilities.includes("restarts");
  const mails = options.capabilities.includes("email");
  const refusesOutdated = options.capabilities.includes("outdated-refusal");
  const emit = (event: SenderEvent) => options.onEvent?.(event);

  let state = initialSenderState;
  const connections = new Map<string, Connection>();
  const createPeer = options.createPeer ?? createSenderPeer;
  const setupTimeoutMs = options.setupTimeoutMs ?? SETUP_TIMEOUT_MS;
  const rehostAfterMs = options.rehostAfterMs ?? REHOST_AFTER_MS;
  let connected = false;
  // Whether a `host` with `turnLinks` went out on this socket, so a `bad-message` may be its refusal.
  let grantsSent = false;
  // Undefined once a server refused it, as one from before 0215 does. Never logged or printed.
  let owner: string | undefined = createLinkId();
  // The one pending re-host after `already-hosted`. Any `host` replaces it: its answer decides again.
  let rehost: ReturnType<typeof setTimeout> | undefined;
  let closing: Promise<void> | undefined;
  // Decision 0033: each link's unsent resume token and the attempt it is for, only in memory and
  // never logged or printed; and the links whose `resume` went out on this socket and wait for an answer.
  // `refused` is the refusal that ended the attempt here, which a dead socket may never have sent (0214).
  const tokens = new Map<string, { attempt: string; token: string; refused?: RefuseReason }>();
  const resuming = new Set<string>();
  // Each request link's offers so far: each told the other end a safety number (0127 point 7). A
  // link removed and added again keeps its count.
  const offers = new Map<string, number>();
  // The request links whose sender said that the number matches, by link ID, with that number: no
  // later connection asks, and the link goes on after CHECK_ATTEMPTS (0127 points 5 and 7). A link
  // removed and added again keeps it.
  const matched = new Map<string, string>();
  // The request links whose answer the requester's side took: they go on too, until removed, because
  // the next answer may wait for a number (0228).
  const taken = new Set<string>();
  // The links removed once tookDetour(): a request's, added again, never says that it went straight.
  const detours = new Set<string>();
  // Refusals held back while `host` waits for the `resume` answers: one with `turn` must reach the
  // server after the `host` that carries its grant (decision 0036), and none may name a link the
  // server doesn't give back (0214).
  let heldRefusals: { linkId: string; attempt: string; reason: RefuseReason }[] = [];
  const heldFor = (linkId: string, attempt: string) =>
    heldRefusals.find((held) => held.linkId === linkId && held.attempt === attempt);
  /** The first refusal of an attempt is the one that ended it. */
  const holdRefusal = (linkId: string, attempt: string, reason: RefuseReason) => {
    if (!heldFor(linkId, attempt)) {
      heldRefusals.push({ linkId, attempt, reason });
    }
  };
  // With "outdated-refusal": the refusals waiting for an outdated attempt's join deadline.
  const refusals = new Set<ReturnType<typeof setTimeout>>();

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
    // As the page's `host` with its relay box ticked or not, plus the links a stall granted.
    const sent = signaling.send({
      t: "host",
      links,
      turn: relay === "allowed",
      ...(grants.length > 0 && { turnLinks: grants }),
      ...(owner && { owner }),
    });
    grantsSent ||= sent && grants.length > 0;
    const held = heldRefusals;
    heldRefusals = [];
    // A link that stopped being hosted meanwhile has no recipient left to refuse.
    for (const { linkId, attempt, reason } of held.filter(({ linkId }) => links.includes(linkId))) {
      signaling.send({ t: "refuse", link: linkId, attempt, reason });
    }
  };

  const sendPath = (linkId: string, connection: Connection, path: ConnectionPath) => {
    // The message names no attempt, so one read late must not count for the attempt that followed.
    if (!connection.pathSent && (connections.get(linkId) ?? connection) === connection) {
      connection.pathSent = signaling.send({ t: "path", link: linkId, path });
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
    if (connection.peer) {
      connection.peer.close();
      emit({ type: "connection-closed", linkId });
    }
  };

  const closeConnections = () => {
    for (const refusal of refusals) {
      clearTimeout(refusal);
    }
    refusals.clear();
    for (const linkId of [...connections.keys()]) {
      closeConnection(linkId);
    }
  };

  // A drop the sender's own peer sees: without restarts it asks the recipient's page to join
  // again as a new attempt once the channel opened.
  const dropped = (linkId: string): SenderAction =>
    restarts ? { type: "dropped", linkId } : { type: "dropped", linkId, rejoin: true };

  const startConnection = async (linkId: string, attempt: string, iceServers: IceServer[]) => {
    const recipient = findRecipient(state, linkId);
    if (!recipient) {
      return;
    }
    closeConnection(linkId);
    // A new attempt: the token was for the one before.
    tokens.delete(linkId);
    const joinedAt = performance.now();
    const connection: Connection = { abort: new AbortController(), early: [] };
    connections.set(linkId, connection);
    // With the relay allowed this grants it and refuses the attempt with "turn", so the
    // recipient's page joins again. Refused, the menu is asked (`allow` answers it); without
    // the menu nobody can answer, so there is no ask: the attempt runs into its setup timeout
    // below (`noAsk`).
    const stall = () =>
      dispatch({
        type: "stalled",
        linkId,
        allowRelay: relay !== "refused",
        ...(!asks && { noAsk: true }),
      });
    connection.deadline = setTimeout(() => {
      // A slow direct route can use up the attempt before its stall (0176).
      if (connections.get(linkId) === connection && connection.peer?.stallHeld) {
        stall();
      }
      if (connections.get(linkId) === connection) {
        sendPath(linkId, connection, "failed");
        emit({ type: "timeout", linkId });
        dispatch({ type: "timeout", linkId });
      }
    }, setupTimeoutMs);
    // A new attempt on a request link: the job's key goes first, before the peer sends anything.
    if (recipient.jobKey !== undefined) {
      sendJobKey(signaling, linkId, recipient.jobKey);
    }

    let signalKey: CryptoKey;
    try {
      signalKey = await deriveSignalKey(recipient.secret, linkId);
    } catch {
      // The attempt ends as a drop instead of waiting for its setup timeout.
      if (connections.get(linkId) === connection) {
        emit({ type: "signal-key-failed", linkId });
        dispatch({ type: "dropped", linkId });
      }
      return;
    }
    if (connection.abort.signal.aborted) {
      return;
    }
    const onPath = (path: OpenPath | undefined) => {
      const latest = findRecipient(state, linkId);
      if (latest) {
        const refused = refusesRelay(latest, attempt, path);
        if (path) {
          sendPath(linkId, connection, refused ? "failed" : path);
        }
        if (!refused) {
          emit({ type: "path", linkId, path });
        }
        dispatch({ type: "path", linkId, attempt, path });
      }
    };
    connection.peer = createPeer({
      signaling,
      linkId,
      attempt,
      signalKey,
      iceServers,
      check: recipient.check === true,
      relayAllowed: recipient.relayAllowed === true,
      ...(options.rtc && { rtc: options.rtc }),
      onPath,
      onOffer() {
        if (recipient.jobKey !== undefined) {
          offers.set(linkId, (offers.get(linkId) ?? 0) + 1);
        }
      },
      onRelayAdded: () => emit({ type: "relay-added", linkId }),
      // Only a request's page may close a link: any recipient of a send link has its key.
      ...(recipient.jobKey !== undefined && {
        onLinkClosed() {
          if (connections.get(linkId) === connection) {
            dispatch({ type: "closed", linkId });
          }
        },
      }),
      // Only for the link's current connection: a replaced one has nothing left to recover.
      onDisconnected: () => {
        if (connections.get(linkId) === connection) {
          host();
        }
      },
      onSetupStalled() {
        if (connections.get(linkId) === connection) {
          stall();
        }
      },
      onOpen(channel, info) {
        clearTimeout(connection.deadline);
        const pathDone = info.path.then(onPath);
        connection.pathDone = pathDone;
        const onForm = recipient.jobKey !== undefined ? options.onForm : undefined;
        // Judged by the longest text, so a refusal says nothing about this text's length, and
        // nothing is sent, not even INIT. With the check on, sendFile refuses after both
        // confirmed instead (`too-small`), so a link's holder can't tell a secret from a file
        // before that. A form decides the payload, so this doesn't apply to it.
        const payload = onForm ? undefined : options.payload();
        if (
          payload?.minChunkBytes !== undefined &&
          !info.check &&
          !textFitsOneChunk(info.maxMessageSize)
        ) {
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
        const answer = onForm
          ? {
              form: (
                fields: Field[],
                signal: AbortSignal,
                group: boolean,
                number: boolean,
                from: string,
              ) => {
                // Only now: FORM shows that whoever holds the link's private key is at the other
                // end of the certificates the number is made of (0127 point 2).
                const withheld = (offers.get(linkId) ?? 0) > CHECK_ATTEMPTS;
                const numbered = info.checkNumber.then((checkNumber) => {
                  if (connections.get(linkId) !== connection) {
                    return undefined;
                  }
                  if (withheld) {
                    emit({ type: "number-withheld", linkId });
                    return undefined;
                  }
                  connection.number = checkNumber;
                  emit({ type: "check-number", linkId, number: checkNumber });
                  return checkNumber;
                });
                return onForm(linkId, fields, signal, group, from, {
                  asked: number,
                  matched: async (ask) =>
                    matched.get(linkId) ??
                    new Promise((resolve) => {
                      connection.confirm = (matches) => {
                        if (matches && connection.number !== undefined) {
                          matched.set(linkId, connection.number);
                          resolve(connection.number);
                        }
                      };
                      void numbered.then((n) => n !== undefined && ask?.(n));
                    }),
                });
              },
            }
          : payload && {
              file: payload.file,
              from: payload.from,
              sha256: payload.sha256,
              ...(payload.minChunkBytes !== undefined && { minChunkBytes: payload.minChunkBytes }),
            };
        if (!answer) {
          dispatch({ type: "dropped", linkId });
          return;
        }
        const confirm = info.check
          ? new Promise<boolean>((resolve) => {
              connection.confirm = resolve;
            })
          : undefined;
        if (confirm) {
          // Shown to the sender only: never sent or logged.
          void info.checkNumber.then((number) => {
            if (connections.get(linkId) === connection) {
              connection.number = number;
              emit({ type: "check-number", linkId, number });
            }
          });
          connection.deadline = setTimeout(() => {
            if (connections.get(linkId) === connection) {
              dispatch({ type: "timeout", linkId });
            }
          }, CHECK_TIMEOUT_MS);
        }
        sendFile({
          channel,
          maxMessageSize: info.maxMessageSize,
          secret: recipient.secret,
          attempt,
          signal: connection.abort.signal,
          ...answer,
          ...(confirm && {
            confirm,
            onChecked: () => {
              clearTimeout(connection.deadline);
              dispatch({ type: "checked", linkId });
            },
          }),
          onAccepted: (offset) => {
            if (recipient.jobKey !== undefined) {
              taken.add(linkId);
            }
            dispatch({ type: "accepted", linkId, resumed: offset > 0 });
          },
          onProgress: (bytesSent) => dispatch({ type: "progress", linkId, bytesSent }),
          onEndSent: () => dispatch({ type: "end-sent", linkId }),
        }).then(
          async (result) => {
            if (result.type === "receipt") {
              dispatch({ type: "receipt-in", linkId });
              let timer: ReturnType<typeof setTimeout> | undefined;
              const path = await Promise.race([
                // Report the path before the socket closes, as the page does for a short transfer.
                // A move just before the end may not have been reported yet, so read it once more.
                pathDone.then(() => connection.peer?.currentPath()),
                new Promise<undefined>((resolve) => {
                  timer = setTimeout(() => resolve(undefined), RECEIPT_PATH_MS);
                }),
              ]);
              clearTimeout(timer);
              // A link removed and added again can be on a new attempt by now.
              if (findRecipient(state, linkId)?.attempt === attempt) {
                dispatch({ type: "receipt", linkId, match: result.match, path });
              }
            } else if (result.type === "check-differs") {
              dispatch({ type: "check-differs", linkId });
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
          (error: unknown) => {
            if (error instanceof UnknownFieldKindError && connections.get(linkId) === connection) {
              // The requester's page is newer: say so (reload, upgrade), not that it broke.
              dispatch({ type: "outdated", linkId, older: "sender" });
            } else if (!connection.abort.signal.aborted) {
              // A lost channel (it is closing or closed by the time its close event rejects the
              // send) asks the recipient's page to join again as a new attempt, as the page would
              // restart ICE. A protocol failure on an open channel, such as a bad ACCEPT offset,
              // would only repeat on a new attempt: it ends as a plain drop, whose `close` effect
              // closes the peer, which then reports no onClose.
              const lost = channel.readyState !== "open";
              dispatch(lost ? dropped(linkId) : { type: "dropped", linkId });
            }
          },
        );
      },
      onClose(reason, _detail, name) {
        // `_detail` can quote SDP: never pass it on.
        emit({ type: "peer-closed", linkId, reason, ...(name && { name }) });
        if (reason === "connection-failed" && !connection.pathDone) {
          sendPath(linkId, connection, "failed");
        }
        if (reason === "outdated" || reason === "peer-outdated") {
          dispatch({
            type: "outdated",
            linkId,
            older: reason === "outdated" ? "sender" : "recipient",
          });
          // The reducer sends no refusal (sender-state.ts). At the join deadline, a recipient page
          // that saw the mismatch has left; any other joiner is unbound. Outlives closeConnection.
          if (refusesOutdated) {
            const refusal = setTimeout(
              () => {
                refusals.delete(refusal);
                if (!closing && hostedLinks(state).includes(linkId)) {
                  signaling.send({ t: "refuse", link: linkId, attempt, reason: "drop" });
                }
              },
              Math.max(0, joinedAt + setupTimeoutMs - performance.now()),
            );
            refusals.add(refusal);
          }
          return;
        }
        // After "It differs" the recipient closes the channel as it should.
        if (recipient.check && connection.said === false) {
          dispatch({ type: "check-differs", linkId });
          return;
        }
        // Without restarts, once the channel opened, the reducer asks the recipient's page to
        // join again as a new attempt; before, the attempt ends as a drop.
        dispatch(dropped(linkId));
      },
    });
    for (const data of connection.early.splice(0)) {
      connection.relayed = connection.peer.handleRelay(data);
    }
  };

  const runEffect = (effect: SenderEffect) => {
    switch (effect.type) {
      case "start":
        void startConnection(effect.linkId, effect.attempt, effect.iceServers);
        break;
      case "restart":
        // Without restarts only while connecting, where the peer would ignore it: with
        // `restarts: false` a join again after the channel opened ends the attempt instead.
        // node-datachannel can't restart ICE (apps/cli/src/rtc.ts), so the CLI's peer's
        // `rejoined` is never called.
        if (restarts) {
          connections.get(effect.linkId)?.peer?.rejoined(effect.iceServers);
        }
        break;
      case "close":
        closeConnection(effect.linkId);
        break;
      case "refuse": {
        const { linkId, attempt, reason } = effect;
        const armed = tokens.get(linkId);
        if (armed?.attempt === attempt) {
          armed.refused ??= reason;
        }
        if (resuming.size > 0) {
          holdRefusal(linkId, attempt, reason);
        } else {
          signaling.send({ t: "refuse", link: linkId, attempt, reason });
        }
        break;
      }
      case "host":
        host();
        break;
    }
  };

  const isUsedUp = (linkId: string) =>
    (offers.get(linkId) ?? 0) >= CHECK_ATTEMPTS && !matched.has(linkId) && !taken.has(linkId);

  const hosting = (s: SenderState) => `${hostedLinks(s)} ${turnLinks(s)}`;

  function dispatch(action: SenderAction): void {
    const previous = state;
    const hosted = hosting(state);
    const next = update(state, action);
    state = next.state;
    if (action.type === "stalled" && next.effects.some((e) => e.type === "close")) {
      // The stall ended the attempt, so the direct route failed: say so before a refusal or the close.
      const connection = connections.get(action.linkId);
      if (connection) {
        sendPath(action.linkId, connection, "failed");
      }
    }
    for (const effect of next.effects) {
      runEffect(effect);
    }
    // Adding, removing and a delivery (which ends a grant) change what to host. A `host` effect already sent it.
    if (hosting(state) !== hosted && !next.effects.some((e) => e.type === "host")) {
      host();
    }
    options.onChange?.(state, action, previous);
    const used = state.recipients.find(
      (r) => isUsedUp(r.linkId) && !isActive(r) && !r.locked && r.status !== "delivered",
    );
    if (used) {
      dispatch({ type: "used-up", linkId: used.linkId });
    }
  }

  const onMessage = (message: ServerMessage) => {
    // Once close() has started, nothing from the server counts. Node's WebSocket already drops
    // frames after close(); this doesn't rely on that, so whatever client the caller passes, a late
    // `resume` can't put a token back in memory, nor a late `joined` start or refuse a connection.
    if (closing) {
      return;
    }
    switch (message.t) {
      case "joined":
        // Keeps socket order: a `left` still waiting on a signal is applied before this join.
        connections.get(message.link)?.pendingLeft?.();
        dispatch({
          type: "joined",
          linkId: message.link,
          attempt: message.attempt,
          iceServers: message.iceServers,
          turn: message.turn,
          // As the page: with its box unticked only a grant lets a join have TURN.
          // "on-stall" answers the ask at a stall instead.
          allowRelay: relay === "allowed",
          // Without restarts (node-datachannel can't restart ICE) a join again once the channel
          // opened ends the attempt and asks the recipient's page to join again as a new attempt.
          ...(!restarts && { restarts: false as const }),
        });
        break;
      case "relay": {
        const connection = connections.get(message.link);
        if (!connection) {
          break;
        }
        if (connection.peer) {
          connection.relayed = connection.peer.handleRelay(message.data);
        } else {
          connection.early.push(message.data);
        }
        break;
      }
      case "left": {
        const linkId = message.link;
        const connection = connections.get(linkId);
        if (!connection?.relayed) {
          dispatch({ type: "left", linkId });
          break;
        }
        // As the page: a signal relayed before `left` is applied first, since it may close the
        // peer with the reason the recipient left, such as its version (`peer-outdated`).
        const apply = () => {
          delete connection.pendingLeft;
          if (connections.get(linkId) === connection) {
            dispatch({ type: "left", linkId });
          }
        };
        connection.pendingLeft = apply;
        // Applied however the relayed signal settles, so a rejection neither loses the `left`
        // nor goes unhandled.
        const settled = () => {
          if (connection.pendingLeft === apply) {
            apply();
          }
        };
        void connection.relayed.then(settled, settled);
        break;
      }
      case "turn-up":
        dispatch({ type: "turn-up", linkId: message.link, attempt: message.attempt });
        break;
      case "error":
        emit({ type: "server-error", code: message.code });
        // Another sender holds the link, or our old socket still does, for up to about a minute
        // (REHOST_AFTER_MS says when): host again, as the page does, until it lets go.
        if (message.code === "already-hosted") {
          clearTimeout(rehost);
          rehost = setTimeout(host, rehostAfterMs);
        }
        // A server from before 0215 refuses `owner`, and one from before 0036 `turnLinks` too, and
        // closes the socket. Drop the newer first, so the reconnect hosts the links without it,
        // and the grants only if that is refused as well (FID-449).
        if (message.code === "bad-message") {
          if (owner) {
            owner = undefined;
          } else if (grantsSent) {
            dispatch({ type: "grants-refused" });
          }
        }
        break;
      case "resume": {
        const { link: linkId, attempt, token } = message;
        const answered = resuming.has(linkId);
        if (token !== undefined) {
          // A token for the attempt in progress: from its arming, or the answer to our `resume`.
          const current = findRecipient(state, linkId)?.attempt === attempt;
          if (answered && !current) {
            holdRefusal(linkId, attempt, "drop");
          }
          const refused = heldFor(linkId, attempt)?.reason;
          if (current || refused) {
            tokens.set(linkId, { attempt, token, ...(refused && { refused }) });
          }
        } else if (answered) {
          heldRefusals = heldRefusals.filter((held) => held.linkId !== linkId);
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
      case "hello":
        if (mails) {
          emit({ type: "hello", mail: message.mail });
        }
        break;
      case "email":
        if (mails) {
          dispatch({
            type: "email",
            linkId: message.link,
            status: message.status,
            mark: message.mark,
            // A refusal without a mark came after the server got the secret: never share that link.
            ...(message.mark === undefined &&
              (message.status === "limit" || message.status === "failed") && {
                fresh: createLink(origin),
              }),
          });
        }
        break;
      default:
        break;
    }
  };

  signaling.subscribe(onMessage);
  signaling.onOpen(() => {
    connected = true;
    grantsSent = false;
    emit({ type: "socket-open" });
    // Take back each held attempt before `host`, which then names its link on this socket too.
    // An attempt that ended here meanwhile is taken back too, only to refuse it: the server would
    // hold its link for the old socket for up to a minute (0214).
    const hosted = hostedLinks(state);
    for (const [linkId, { attempt, token, refused }] of [...tokens]) {
      tokens.delete(linkId);
      if (
        hosted.includes(linkId) &&
        signaling.send({ t: "resume", link: linkId, attempt, token })
      ) {
        resuming.add(linkId);
        if (refused) {
          holdRefusal(linkId, attempt, refused);
        }
      }
    }
    host();
  });
  signaling.onClose((info) => {
    connected = false;
    emit({ type: "socket-closed", code: info.code, byClient: info.byClient });
    if (info.byClient) {
      return;
    }
    // A `resume` this socket never answered may have been refused: the token is spent either way.
    const unanswered = [...resuming];
    resuming.clear();
    // A link the server gave back keeps its refusal with its new token. The others have no token.
    heldRefusals = [];
    for (const linkId of unanswered) {
      dispatch({ type: "resume-refused", linkId });
    }
    // The server forgot these joins with the socket, except the attempts it holds for a takeover;
    // the other recipients will join again.
    dispatch({ type: "server-lost", armed: armedLinks(state, tokens) });
  });

  return {
    state: () => state,
    add(name, { check = false, email, request, relay: allowed } = {}) {
      if (check && !options.capabilities.includes("check")) {
        throw new Error("a check link needs the check capability");
      }
      if (email && !mails) {
        throw new Error("an emailed link needs the email capability");
      }
      const link = request?.link ?? createLink(origin);
      const ended = tokens.get(link.linkId)?.attempt;
      // Hosts the new link: dispatch hosts on any change to the hosted links.
      dispatch({
        type: "add",
        link,
        name,
        check,
        ...(email && { email: email.to }),
        ...(request && { jobKey: request.jobKey }),
        ...(request && isUsedUp(link.linkId) && { usedUp: true }),
        ...(allowed && { relay: true }),
        ...(detours.has(link.linkId) && { unsure: true }),
        ...(ended !== undefined && { ended }),
      });
      if (!findRecipient(state, link.linkId)) {
        return undefined;
      }
      // After `add`, so the server already hosts the link this names.
      if (
        email &&
        !signaling.send({
          t: "email",
          link: link.linkId,
          to: email.to,
          secret: link.secret,
          from: email.from,
          lang: email.lang,
        })
      ) {
        dispatch({ type: "email", linkId: link.linkId, status: "failed" });
      }
      return link.linkId;
    },
    usedUp: isUsedUp,
    remove(linkId) {
      const recipient = findRecipient(state, linkId);
      if (recipient && tookDetour(recipient)) {
        detours.add(linkId);
      }
      taken.delete(linkId);
      // The reducer closes an active recipient's connection, and dispatch hosts the rest.
      dispatch({ type: "remove", linkId });
    },
    allow(linkId) {
      // The reducer grants the asking link, hosts it with `turnLinks` and refuses the waiting
      // attempt with "turn", so the recipient's page joins again with the relay.
      dispatch({ type: "allow", linkId });
    },
    setRelay(allowed) {
      relay = allowed ? "allowed" : "refused";
      const before = state;
      // Answers every open ask, as the page's box does: a change hosts and refuses those attempts.
      if (allowed) {
        dispatch({ type: "allow" });
      }
      // Hosts with the new setting, unless the allow already did.
      if (state === before) {
        host();
      }
    },
    fileLost() {
      dispatch({ type: "file-lost" });
    },
    reset(next = options.relay) {
      if (!options.capabilities.includes("reset")) {
        throw new Error("a reset needs the reset capability");
      }
      // Before the reset, so a list that was hosted is hosted empty with the relay it goes on with.
      relay = next;
      dispatch({ type: "reset" });
    },
    closeConnections,
    confirm(linkId, matches, number) {
      const connection = connections.get(linkId);
      if (connection?.number === number) {
        connection.said = matches;
        connection.confirm?.(matches);
      }
    },
    close() {
      if (closing) {
        return closing;
      }
      clearTimeout(rehost);
      rehost = undefined;
      tokens.clear();
      resuming.clear();
      heldRefusals = [];
      closeConnections();
      closing = signaling.close();
      return closing;
    },
  };
}
