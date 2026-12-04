import { type ChildProcess, fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { ServerMessage } from "@fidant/protocol";
import { deriveSignalKey } from "@fidant/transfer/keys";
import { createSenderPeer, type Peer } from "@fidant/transfer/peer";
import {
  createRequestKeyPair,
  deriveRequestSecret,
  encodePublicKey,
  keyFingerprint,
  parseRequestLocation,
} from "@fidant/transfer/request";
import { hashFile, sendFile } from "@fidant/transfer/send-file";
import { connectSignaling } from "@fidant/transfer/signaling-client";

// A request job (decision 0063) as a spec plays it: a forked Node process that answers the request
// link the Ask for a file page shows, as `fidant --answer` (FID-645) will. It makes its own ECDH
// key pair, hosts the request's link ID, and on each new pairing (a `joined` with a new attempt)
// sends its raw public key as its first `relay`, unsealed, before any sealed signal, as
// packages/transfer/src/request.ts says. It derives the link secret with the role "job", and,
// unless told to stay quiet, makes the sender's peer and sends its file with a `from` name.
//
// It reaches the stack only through the recording proxy whose certificate is its
// NODE_EXTRA_CA_CERTS, so every frame it sends or gets is recorded, leak-checked and checked
// against the protocol (decision 0049).
//
// Decision 0071's "Key capture": the job holds its own key pair, so it reports the derived secret
// and the ECDH shared bits, which the spec watches as class K. They go over the IPC channel only,
// never stdout or stderr, which this process never writes to. The private key can't be exported,
// so it is never reported. Its public key and the fingerprint are not secret (0071).
//
// The spec drives it with IPC messages instead of sleeps: `start` hands it the request link, the
// signaling URL and the file, `leave` closes it. It answers with events: `keys` once its keys are
// made, `joined` for each new pairing, `left` when the page leaves a pairing, with how many relays
// that pairing got from the page, `sent` with the transfer's result, and `failed` on an error,
// with no secret in it.

/** What the spec sends the job. */
export type JobCommand =
  | {
      t: "start";
      /** The request link the page shows. */
      link: string;
      /** Like wss://127.0.0.1:<port>/signal, the recording proxy's. */
      signal: string;
      /** False: send the key on each pairing and nothing else, so the page pins it and waits. */
      send: boolean;
      file: { name: string; type: string; base64: string };
      from: string;
    }
  | { t: "leave" };

/** What the job reports. Only here do its secret and shared bits leave it. */
export type JobEvent =
  | {
      t: "keys";
      fingerprint: string;
      /** The link secret, 43 base64url characters. */
      secret: string;
      /** The ECDH shared bits, base64url. */
      shared: string;
    }
  | { t: "joined"; attempt: string }
  | { t: "left"; attempt: string; relays: number }
  | { t: "sent"; result: string }
  | { t: "failed"; what: string };

export interface RequestJob {
  child: ChildProcess;
  /** Every event so far, in order. */
  events: JobEvent[];
  /** Resolves with the first event, from now or earlier, that `match` takes. Rejects if the job exits first. */
  next<T extends JobEvent["t"]>(
    t: T,
    match?: (event: Extract<JobEvent, { t: T }>) => boolean,
  ): Promise<Extract<JobEvent, { t: T }>>;
  /** Asks the job to close its peers and its socket, and resolves once it has exited. */
  leave(): Promise<number | null>;
  /** Resolves with the exit code once the process has ended. */
  exited: Promise<number | null>;
}

const self = fileURLToPath(import.meta.url);

/**
 * Forks a job that trusts the PEM certificate `cert` (the recording proxy's) and sends it `start`.
 * Its stdout and stderr are kept for a failure's message only; the job writes nothing there.
 */
export function startRequestJob(
  cert: string,
  start: Omit<Extract<JobCommand, { t: "start" }>, "t">,
): RequestJob {
  const child = fork(self, [], {
    env: { ...process.env, NODE_EXTRA_CA_CERTS: cert },
    execArgv: [],
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let output = "";
  child.stdout?.on("data", (data: Buffer) => {
    output += data.toString();
  });
  child.stderr?.on("data", (data: Buffer) => {
    output += data.toString();
  });
  const events: JobEvent[] = [];
  const waiters = new Set<() => void>();
  child.on("message", (event: JobEvent) => {
    events.push(event);
    for (const waiter of [...waiters]) {
      waiter();
    }
  });
  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => {
      resolve(code);
      for (const waiter of [...waiters]) {
        waiter();
      }
    });
  });
  let ended = false;
  void exited.then(() => {
    ended = true;
  });
  const next: RequestJob["next"] = (t, match = () => true) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const found = events.find(
          (event): event is Extract<JobEvent, { t: typeof t }> =>
            event.t === t && match(event as Extract<JobEvent, { t: typeof t }>),
        );
        if (found) {
          waiters.delete(check);
          resolve(found);
        } else if (ended || child.exitCode !== null) {
          waiters.delete(check);
          reject(new Error(`the request job exited before "${t}": ${output}`));
        }
      };
      waiters.add(check);
      check();
    });
  child.send({ t: "start", ...start } satisfies JobCommand);
  return {
    child,
    events,
    next,
    async leave() {
      if (child.connected) {
        child.send({ t: "leave" } satisfies JobCommand);
      }
      return exited;
    },
    exited,
  };
}

const report = (event: JobEvent) => process.send?.(event);

const base64url = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("base64url");

/** The job itself, in the forked process. */
async function run(start: Extract<JobCommand, { t: "start" }>): Promise<() => Promise<void>> {
  const request = parseRequestLocation(new URL(start.link));
  if (!request) {
    throw new Error("not a request link");
  }
  const { linkId } = request;
  const keys = await createRequestKeyPair();
  const publicKey = await encodePublicKey(keys);
  const secret = await deriveRequestSecret(keys, "job", linkId, request.publicKey);
  const pageKey = await crypto.subtle.importKey(
    "raw",
    Buffer.from(request.publicKey, "base64url"),
    { name: "ECDH", namedCurve: "P-256" },
    true,
    [],
  );
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: pageKey },
    keys.privateKey,
    256,
  );
  report({
    t: "keys",
    fingerprint: await keyFingerprint(publicKey),
    secret,
    shared: base64url(shared),
  });
  const signalKey = await deriveSignalKey(secret, linkId);
  // node-datachannel only in the job's own process, never in the spec's.
  const { NodeRTC } = await import("../../cli/src/rtc.ts");
  const file = new File([Buffer.from(start.file.base64, "base64")], start.file.name, {
    type: start.file.type,
  });
  const sha256 = hashFile(file);
  const abort = new AbortController();

  const signaling = connectSignaling({ url: start.signal });
  const seen = new Set<string>();
  type Pairing = { attempt: string; peer?: Peer; relays: number; sent?: true };
  let current: Pairing | undefined;
  const drop = () => {
    current?.peer?.close();
    current = undefined;
  };
  signaling.onOpen(() => {
    signaling.send({ t: "host", links: [linkId], turn: false });
  });
  signaling.subscribe((message: ServerMessage) => {
    switch (message.t) {
      case "joined": {
        if (message.link !== linkId || seen.has(message.attempt)) {
          // A repeated `joined` for an attempt it has: the page's rejoin, which a new peer would break.
          break;
        }
        seen.add(message.attempt);
        drop();
        const pairing: Pairing = { attempt: message.attempt, relays: 0 };
        current = pairing;
        // The wire rule: the job's key first, unsealed, before any sealed signal.
        signaling.send({ t: "relay", link: linkId, data: publicKey });
        report({ t: "joined", attempt: message.attempt });
        if (!start.send) {
          break;
        }
        pairing.peer = createSenderPeer({
          signaling,
          linkId,
          attempt: message.attempt,
          signalKey,
          iceServers: message.iceServers as RTCIceServer[],
          check: false,
          rtc: NodeRTC,
          onOpen(channel, info) {
            sendFile({
              channel: channel as unknown as Parameters<typeof sendFile>[0]["channel"],
              maxMessageSize: info.maxMessageSize,
              file,
              from: start.from,
              secret,
              attempt: pairing.attempt,
              sha256,
              signal: abort.signal,
              onAccepted() {},
              onProgress() {},
            }).then(
              (result) => {
                pairing.sent = true;
                report({
                  t: "sent",
                  result: result.type === "receipt" ? `receipt ${result.match}` : result.type,
                });
              },
              (error: unknown) =>
                report({ t: "failed", what: `send: ${(error as Error).name ?? "error"}` }),
            );
          },
          onClose(reason) {
            // The page closes the connection once it has the file.
            if (current === pairing && !pairing.sent) {
              report({ t: "failed", what: `peer closed: ${reason}` });
            }
          },
        });
        break;
      }
      case "relay":
        if (message.link === linkId && current) {
          current.relays++;
          void current.peer?.handleRelay(message.data);
        }
        break;
      case "left":
        if (message.link === linkId && current) {
          report({ t: "left", attempt: current.attempt, relays: current.relays });
          drop();
        }
        break;
      case "error":
        report({ t: "failed", what: `server error: ${message.code}` });
        break;
    }
  });
  return async () => {
    abort.abort();
    drop();
    await Promise.race([
      signaling.close(),
      new Promise((resolve) => setTimeout(resolve, 1000).unref()),
    ]);
  };
}

if (import.meta.main && process.send) {
  let leave: Promise<() => Promise<void>> | undefined;
  process.on("message", (command: JobCommand) => {
    if (command.t === "start" && !leave) {
      leave = run(command);
      leave.catch((error: unknown) => {
        report({ t: "failed", what: `start: ${(error as Error).message}` });
        process.exit(1);
      });
    } else if (command.t === "leave") {
      void (leave ?? Promise.resolve(async () => {}))
        .then((close) => close())
        .finally(() => process.exit(0));
    }
  });
  // The spec's side of the channel closed: the spec is gone, so the job goes too.
  process.on("disconnect", () => process.exit(0));
}
