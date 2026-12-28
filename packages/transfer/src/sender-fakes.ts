// For tests only: a fake signaling server, peer and peer connection class to hand a sender
// (the CLI's createSender) as its seams, so a test can join, open and close attempts
// without a network, and a pair of data channel ends (channelPair) for the real sendFile and
// receiveFile to talk over. Nothing a sender runs imports this file, which apps/cli/src/parity.test.ts
// checks. Like the rest of the package it imports no Node module.

import type { ClientMessage, IceServer, ServerMessage } from "@fidant/protocol";
import {
  decodeEnd,
  decodeInit,
  encodeAccept,
  encodeCheck,
  encodeCredit,
  FrameReader,
  FrameWriter,
  RecipientKind,
  SenderKind,
} from "./frames.ts";
import { deriveFileKey } from "./keys.ts";
import type { createSenderPeer, OpenPath, Peer, PeerOptions } from "./peer.ts";
import { receiveFile } from "./receive-file.ts";
import type { connectSignaling, SignalingClient, SignalingClose } from "./signaling-client.ts";

/** The seams the fakes replace: the signaling client, the peer and its connection class. */
export type FakeSeams = {
  connect: typeof connectSignaling;
  createPeer: typeof createSenderPeer;
  rtc: typeof RTCPeerConnection;
};

const SERVERS: IceServer[] = [
  { urls: ["stun:turn.example:3478"] },
  { urls: ["turn:turn.example:3478?transport=udp"], username: "u", credential: "c" },
];

export { hasTurn } from "./peer.ts";

/**
 * `rejoins`: how often the sender called the peer's `rejoined`, which would try an ICE restart.
 * `resumes`: how often it called `resumed`.
 * `now`: what the peer's `currentPath` reads.
 */
export type FakePeer = PeerOptions & {
  closed: boolean;
  rejoins: number;
  resumes: number;
  now: OpenPath | undefined | Promise<OpenPath | undefined>;
};

export type Fakes = {
  /** What createSender takes as `connect`, `createPeer` and `rtc`. */
  seams: FakeSeams;
  /** Every message the sender sent to the server, each `host` without its random `owner`. */
  sent: ClientMessage[];
  /** The `owner` of each `host` in `sent`, in order (decision 0215). */
  owners: (string | undefined)[];
  peers: FakePeer[];
  /** The configuration each peer connection was made with. */
  configs: RTCConfiguration[];
  receive(message: ServerMessage): void;
  /** Opens the signaling socket. */
  open(): void;
  /**
   * Drops the signaling socket as the network would (`byClient` false). Until the next `open`,
   * `send` returns false and records nothing, as the real client does on a closed socket.
   */
  drop(code?: number, byClient?: boolean): void;
  /** What a server with 0036 would answer: `turn` for the link from the last `host`. */
  join(linkId: string, attempt: string): Promise<FakePeer>;
  /** How often the sender closed the signaling client. */
  closes(): number;
  /**
   * Keeps the signaling socket from closing, as a server that never answers the close frame,
   * until the returned function runs.
   */
  holdClose(): () => void;
};

/** Records the configuration each peer connection was made with. */
function fakeRtc(configs: RTCConfiguration[]): typeof RTCPeerConnection {
  class FakeRTC {
    constructor(config: RTCConfiguration = {}) {
      configs.push(config);
    }
  }
  return Object.assign(FakeRTC, {
    generateCertificate: async () => ({}) as RTCCertificate,
  }) as unknown as typeof RTCPeerConnection;
}

export function fakes(): Fakes {
  const sent: ClientMessage[] = [];
  const owners: (string | undefined)[] = [];
  const peers: FakePeer[] = [];
  // Wakes a join waiting for its peer, which comes after the signal key's WebCrypto derivation.
  let peerMade: (() => void) | undefined;
  const configs: RTCConfiguration[] = [];
  const listeners: ((message: ServerMessage) => void)[] = [];
  const opens: (() => void)[] = [];
  let closeCalls = 0;
  let held: Promise<void> | undefined;
  const closes: ((info: SignalingClose) => void)[] = [];
  let dropped = false;
  const client: SignalingClient = {
    send(message) {
      if (dropped) {
        return false;
      }
      if (message.t === "host") {
        const { owner, ...host } = message;
        owners.push(owner);
        sent.push(host);
      } else {
        sent.push(message);
      }
      return true;
    },
    subscribe(listener) {
      listeners.push(listener);
      return () => {};
    },
    onOpen(listener) {
      opens.push(listener);
      return () => {};
    },
    onClose(listener) {
      closes.push(listener);
      return () => {};
    },
    close() {
      closeCalls++;
      return held ?? Promise.resolve();
    },
  };
  const receive = (message: ServerMessage) => {
    for (const listener of listeners) {
      listener(message);
    }
  };
  return {
    seams: {
      connect: () => client,
      rtc: fakeRtc(configs),
      createPeer(options) {
        const record: FakePeer = {
          ...options,
          closed: false,
          rejoins: 0,
          resumes: 0,
          now: "direct",
        };
        peers.push(record);
        // Makes the connection as peer.ts does: with STUN only, through the class it was given.
        const stun = options.iceServers.map((server) => ({
          urls: [server.urls].flat().filter((url) => url.startsWith("stun:")),
        }));
        new (options.rtc as unknown as new (config: RTCConfiguration) => unknown)({
          iceServers: stun,
        });
        const peer = {
          handleRelay: async () => {},
          answered: false,
          rejoined() {
            record.rejoins++;
          },
          resumed() {
            record.resumes++;
          },
          currentPath: async () => record.now,
          close() {
            record.closed = true;
          },
        } as unknown as Peer;
        peerMade?.();
        return peer;
      },
    },
    sent,
    owners,
    peers,
    configs,
    receive,
    closes: () => closeCalls,
    holdClose() {
      let release: () => void = () => {};
      held = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
    open() {
      dropped = false;
      for (const listener of opens) {
        listener();
      }
    },
    drop(code = 1006, byClient = false) {
      dropped = true;
      for (const listener of closes) {
        listener({ code, byClient });
      }
    },
    async join(linkId, attempt) {
      const last = sent.filter((m) => m.t === "host").at(-1);
      const turn = last?.t === "host" && (last.turn || (last.turnLinks ?? []).includes(linkId));
      const before = peers.length;
      // Under mock timers this guard only fires on a tick past it.
      const made = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("no peer within 5 s")), 5000);
        peerMade = () => {
          clearTimeout(timer);
          peerMade = undefined;
          resolve();
        };
      });
      receive({ t: "joined", link: linkId, attempt, iceServers: SERVERS, turn });
      await made;
      const peer = peers.at(-1);
      if (!peer || peers.length !== before + 1) {
        throw new Error("no peer was made for the join");
      }
      return peer;
    },
  };
}

/** Two data channel ends wired to each other; closing either closes both. */
export function channelPair() {
  const ends = [new EventTarget(), new EventTarget()] as const;
  let readyState: RTCDataChannelState = "open";
  const make = (self: EventTarget, other: EventTarget) =>
    Object.assign(self, {
      bufferedAmount: 0,
      bufferedAmountLowThreshold: 0,
      get readyState() {
        return readyState;
      },
      send(data: Uint8Array) {
        const copy = data.slice();
        setTimeout(() => {
          if (readyState === "open") {
            other.dispatchEvent(new MessageEvent("message", { data: copy.buffer }));
          }
        });
      },
      close() {
        if (readyState === "open") {
          readyState = "closed";
          for (const end of ends) {
            end.dispatchEvent(new Event("close"));
          }
        }
      },
    });
  return { sender: make(ends[0], ends[1]), recipient: make(ends[1], ends[0]) };
}

/** An open data channel whose recipient takes the file with the real receiveFile and sends its RECEIPT. Its frames need setTimeout. */
export function receivingChannel(secret: string, attempt: string): RTCDataChannel {
  const { sender, recipient } = channelPair();
  receiveFile({
    channel: recipient,
    maxMessageSize: 65536,
    secret,
    attempt,
    signal: new AbortController().signal,
    onOffer: async () => ({
      write: async () => {},
      close: async () => undefined,
      abort: async () => {},
    }),
    onProgress() {},
  }).catch(() => {});
  return sender as unknown as RTCDataChannel;
}

/** An open data channel that never answers: a transfer on it stays in flight. */
export function silentChannel(): RTCDataChannel {
  return Object.assign(new EventTarget(), {
    readyState: "open",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    send() {},
    close() {},
  }) as unknown as RTCDataChannel;
}

/**
 * An open data channel whose recipient accepts the file and then grants `credit` CHUNKs, none
 * by default: the transfer reaches "receiving" and stays there once the credit is used. It sends
 * a matching RECEIPT only with `answer` "take". `offset` is the ACCEPT's. `secret` is the link's,
 * `attempt` the join's.
 * With `answer` "decline", the recipient declines the offer instead, and with "stop" it sends
 * DECLINE right after accepting, as a group link's card that cuts a sender (0125). With `check`, the
 * recipient sends that CHECK verdict right after INIT, as a recipient with the safety number on.
 * With `form`, a FORM body, the recipient sends it next, as a requester's page (0107).
 */
export function acceptingChannel(
  secret: string,
  attempt: string,
  credit = 0,
  offset = 0,
  answer: "accept" | "decline" | "stop" | "take" = "accept",
  check?: boolean,
  form?: Uint8Array<ArrayBuffer>,
): RTCDataChannel {
  const target = new EventTarget();
  let reader: FrameReader | undefined;
  let writer: FrameWriter | undefined;
  let incoming = Promise.resolve();
  const handle = async (data: Uint8Array) => {
    if (!reader) {
      const key = await deriveFileKey(secret, decodeInit(data), attempt);
      reader = new FrameReader(key, "s");
      writer = new FrameWriter(key, "r");
      if (check !== undefined) {
        const verdict = await writer.encrypt(RecipientKind.CHECK, encodeCheck(check));
        target.dispatchEvent(new MessageEvent("message", { data: verdict.buffer }));
      }
      if (form) {
        const fields = await writer.encrypt(RecipientKind.FORM, form);
        target.dispatchEvent(new MessageEvent("message", { data: fields.buffer }));
      }
      return;
    }
    const frame = await reader.decrypt(data);
    if (frame.kind === SenderKind.END && writer && answer === "take") {
      const receipt = await writer.encrypt(RecipientKind.RECEIPT, decodeEnd(frame.body).sha256);
      target.dispatchEvent(new MessageEvent("message", { data: receipt.buffer }));
    }
    if (frame.kind === SenderKind.META && writer) {
      if (answer === "decline") {
        const decline = await writer.encrypt(RecipientKind.DECLINE, new Uint8Array(0));
        target.dispatchEvent(new MessageEvent("message", { data: decline.buffer }));
        return;
      }
      const accept = await writer.encrypt(RecipientKind.ACCEPT, encodeAccept(offset));
      target.dispatchEvent(new MessageEvent("message", { data: accept.buffer }));
      if (credit > 0) {
        const grant = await writer.encrypt(RecipientKind.CREDIT, encodeCredit(credit));
        target.dispatchEvent(new MessageEvent("message", { data: grant.buffer }));
      }
      if (answer === "stop") {
        const stop = await writer.encrypt(RecipientKind.DECLINE, new Uint8Array(0));
        target.dispatchEvent(new MessageEvent("message", { data: stop.buffer }));
      }
    }
  };
  return Object.assign(target, {
    readyState: "open",
    bufferedAmount: 0,
    bufferedAmountLowThreshold: 0,
    send(data: ArrayBuffer | ArrayBufferView) {
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
        : new Uint8Array(data);
      incoming = incoming.then(() => handle(bytes));
    },
    close() {},
  }) as unknown as RTCDataChannel;
}

/**
 * What the peer hands onOpen: the channel's limit and a path that is read later. With
 * `checkNumber`, the connection has the safety number on and gives that number.
 */
export function openInfo(
  path = "direct",
  maxMessageSize = 65536,
  checkNumber?: string,
): Parameters<NonNullable<PeerOptions["onOpen"]>>[1] {
  return {
    maxMessageSize,
    path: Promise.resolve(path),
    check: checkNumber !== undefined,
    checkNumber: Promise.resolve(checkNumber ?? ""),
  } as unknown as Parameters<NonNullable<PeerOptions["onOpen"]>>[1];
}
