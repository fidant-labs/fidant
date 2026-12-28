// The CLI's sender: hosts any number of links on the signaling server and
// sends the file, or a secret text, over WebRTC to each browser that opens one, with the send page's
// own modules: the link, signal sealing and the peer (peer.ts), the frame
// protocol with its backpressure (send-file.ts) and the sender reducer
// (sender-state.ts), wired by the shared sender controller (sender-controller.ts).
// This file reads the file or the text, hashes it, connects the signaling client,
// gives a granted link's connection TURN from the start, turns the controller's
// events into status lines and caps the close. The menu (menu.ts) and the send
// without it (send.ts) are views of this one controller.
//
// What the page does that this does not, yet (FID-519):
// - Relay: the CLI hosts as the page does with its relay box unticked, so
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
//   A drop the CLI sees first, its own connection failing or closing after
//   the channel opened, does the same (`dropped` with `rejoin`). The new attempt
//   gets a new connection, and the recipient's ACCEPT names the offset it kept,
//   so the file continues from there (send-file.ts). The controller never calls
//   the peer's `rejoined`, which would try the restart, because this file passes
//   it no "restarts" capability (CLI_CAPABILITIES).
// - No email. With `check`, every link the run hosts (but an answered request's) has the
//   safety number on, as the page's with its check ticked: the controller reports each number
//   (`onCheckNumber`), the view shows it, and `confirm` gives the sender's verdict. The number
//   is never logged. A request whose FORM asks for the number reports it too: `fidant submit`
//   prints it for the requester to compare (0120 point 4). With `askNumber` the sender is asked
//   about a request's number first, whatever FORM says (0127 point 9).
//
// A dropped signaling socket is taken over as the page does (0033): the
// controller keeps each link's resume token for its attempt in memory only, and
// never logs or prints it. `server-lost` leaves an armed recipient as it is,
// and the new socket sends `resume` for each before `host`, which waits for
// the answers. It does so for an attempt that ended meanwhile too, and then
// refuses it, so the server lets the link go (0214). After the takeover the server may send `joined` for the same
// attempt, which the page answers with an ICE restart. Here, as for any join
// again once the channel opened, it ends the attempt with "turn", and the
// recipient's page joins again as a new attempt (FID-718).
//
// A secret text goes as the page sends one (FID-536): this file makes an
// in-memory File from textFile, whose size pads it to one chunk. Sent alone, the
// controller refuses a connection that can't carry the longest text in one chunk
// with `unsendable`: before anything is sent with the check off, and with
// `check` only after both confirmed (`too-small` from sendFile, as on the page
// with its check on). It passes `minChunkBytes` so sendFile refuses one too. A
// secret sent with files has no such rule, as on the page (FID-774).
//
// Every send goes as one bundle (bundle.ts, 0111, 0114), as the page does: the files, in order,
// then the secrets, or in an answer to a request (fidant submit) the form's order. The bundle is
// hashed once, when it is first sent.
//
// A file that changes or goes away while the CLI runs can't be read any
// more: path-source.ts rejects every later read of it. The first failed read, a chunk
// or the checksum, of any file in the send, logs one line and calls the controller's
// `fileLost`, which fails every link that hasn't got the send and hosts none of them
// again (0094). The aborts of close() are not a lost file.
//
// Submitting to a request (fidant submit), the requester's page sends its form (FORM, 0107) on
// every attempt. This file answers a form with as many file, text and choice fields as the run has
// files, texts and `picks` (0129, 0130): the files fill the file fields in order, and the picks the
// choice fields. With `askText` a person types the texts instead, however many, and with `askPick`
// and no `picks` a person answers the choices: each is asked for once the form has come, and the
// attempt sends nothing until the last is answered. Later attempts get the same answer, so a drop
// asks for nothing twice. A group's link is let go while anything is asked for and hosted again
// after, as on the submit page (0108). A choice's answer goes as a text does, so a lone one keeps
// to one padded CHUNK, whose size says nothing of the pick (0115 point 5).
// The requester's name, if the form has one, goes to `onRequester` once, before anything is asked
// for, under the same rule as a label (0145 point 6).
// Each field's label and kind go to `onLabel` once, a text's label to `askText` and a choice to
// `askPick`, never to `log`: labels and options are the requester's own text, held to class M's
// rule (0107 point 13, 0115 point 10). Nor does a pick, which is content. A group request takes at
// most MAX_GROUP_FILES_BYTES of files (0116 point 5). Any other form, one of more than MAX_FIELDS
// fields, whose labels go nowhere, or one that changed since the first attempt in its fields or its
// group, is logged as a problem and handed to `onFormProblem`, and the attempt sends nothing until
// it ends.
//
// Nothing here prints the file's content, the secret text, a pick or a key. The links
// carry their secrets; the views decide what to do with them (0061).

import { BUNDLE_NAME, bundleSource, MAX_GROUP_FILES_BYTES } from "@fidant/transfer/bundle";
import { type Field, MAX_FIELDS, sameFields } from "@fidant/transfer/form";
import { createSenderPeer, hasTurn } from "@fidant/transfer/peer";
import type { RequestTarget } from "@fidant/transfer/request";
import { TAKE_MS } from "@fidant/transfer/request-pin";
import { type FileSource, type SendPayload, watchReads } from "@fidant/transfer/send-file";
import {
  type Capability,
  createSenderController,
  type FormCheck,
  type SenderEvent,
} from "@fidant/transfer/sender-controller";
import { CHECK_ATTEMPTS, findRecipient, type SenderState } from "@fidant/transfer/sender-state";
import { connectSignaling, REHOST_AFTER_MS } from "@fidant/transfer/signaling-client";
import { MAX_TEXT_BYTES, TEXT_TYPE, textFile } from "@fidant/transfer/text-secret";
import { hashSource } from "./hash.ts";
import { openPathSource, type PathSource } from "./path-source.ts";
import { type ChoiceField, givenAnswer } from "./pick.ts";
import { relaysReleased } from "./relay-release.ts";
import { NodeRTC } from "./rtc.ts";
import { serverLines } from "./send-words.ts";
import type { SignalingServer } from "./signaling.ts";

/**
 * What to send: the files at `paths`, in order, then the secret `texts` in theirs (each at most
 * MAX_TEXT_LENGTH UTF-16 units, not empty), at least one item, unless a request's texts or picks are given or
 * asked for (`picks`, `askText`, `askPick`), and at most MAX_ITEMS (main.ts checks).
 * `picks`, only for a request: the --pick values as given, one per choice field in the form's
 * order, unchecked until the form has come. None, or an empty list, means none were given.
 */
export type SenderInput = {
  paths?: readonly string[];
  texts?: readonly string[];
  picks?: readonly string[];
};

export type SenderOptions = SenderInput & {
  /** Like https://fidant.se. Links are built on it. */
  origin: string;
  /** Like wss://fidant.se/signal: the signaling server the origin's pages use (signaling.ts). */
  signalingUrl: string;
  relayUrls: SignalingServer["relayUrls"];
  /** Whether our relay may carry a transfer that can't connect directly. */
  relay?: boolean;
  /**
   * Whether a person can answer the ask to allow our relay for one link (the menu). Without it a
   * stall with the relay refused asks nobody and runs into the setup timeout.
   */
  asks?: boolean;
  /** Whether every link this run hosts, but an answered request's, has the safety number on. */
  check?: boolean;
  /**
   * Called with a check link's safety number once its channel opens, for the view to show and
   * the sender to compare, and with a request's when its FORM asks for it (0120), unless
   * `askNumber` asks about it. Never log it.
   */
  onCheckNumber?(linkId: string, number: string): void;
  /**
   * Submitting to a request: asks the sender whether the requester's side shows the same `number`,
   * before anything is asked for or sent (0127). True is a match, which holds for the link's later
   * connections too, and false says that they differ. Undefined, as when `signal` aborted with the
   * connection, is no answer: the next connection asks again.
   */
  askNumber?(number: string, signal: AbortSignal): Promise<boolean | undefined>;
  /**
   * With `askNumber`: the link can't be sent to, because the numbers differ or because it is a
   * group's, which has no number. The attempt sends nothing until it ends: the caller ends the run.
   */
  onUnchecked?(linkId: string, why: "differs" | "no-number"): void;
  /** The sender's own name, which META carries to every recipient; checked by fromProblem. */
  from?: string;
  /** Status lines for a person; never file content or keys. */
  log(line: string): void;
  /**
   * Called when a request's form can't be answered with what this run sends, after the problem
   * is logged. The attempt sends nothing until it ends: the caller ends the run.
   */
  onFormProblem?(linkId: string): void;
  /**
   * Called once with the name the requester gave, if any, before any `onLabel`, `askText` or
   * `askPick`, and before a form is refused too. Not verified, not printable as given, and never
   * for a log, as a label (0145 point 9).
   */
  onRequester?(name: string): void;
  /**
   * Called once per field of a request's form, in order and before a form is refused too, unless
   * it has more than MAX_FIELDS, with its label and kind, like "Contract (file)": the requester's
   * own text, class M (0001). Not printable as given, and never for a log.
   */
  onLabel?(label: string): void;
  /**
   * Asks a person for the text of one field of a request's form, under its label (class M, as
   * `onLabel`'s), one field at a time and once each, and resolves with a text that secretProblem
   * takes. `signal` aborts when the sender closes. A rejection sends nothing: the caller ends the
   * run. Without it, the text fields take `texts`.
   */
  askText?(label: string, signal: AbortSignal): Promise<string>;
  /**
   * Asks a person for the answer to one choice field, under `askText`'s rules, and resolves with a
   * text that isChoiceAnswer takes. Never called when there are `picks`. The field's label and
   * options are never for a log.
   */
  askPick?(field: ChoiceField, signal: AbortSignal): Promise<string>;
  /** Called after every change to the recipients. */
  onChange?(state: SenderState): void;
  /**
   * Submitting to a request: called on each `already-hosted`, the server's refusal to host a link
   * another socket holds, unless that may be the CLI's own lost one.
   */
  onRefused?(): void;
  /** For tests: the signaling client, the peer and the peer connection class. */
  connect?: typeof connectSignaling;
  createPeer?: typeof createSenderPeer;
  rtc?: typeof RTCPeerConnection;
  /** For tests: how long an attempt may take to open. SETUP_TIMEOUT_MS without it. */
  setupTimeoutMs?: number;
  /** For tests: how long to wait before hosting again after `already-hosted`. REHOST_AFTER_MS without it. */
  rehostAfterMs?: number;
  /** For tests: how long close waits for the signaling socket to close. CLOSE_WAIT_MS without it. */
  closeWaitMs?: number;
};

/** A socket the server lost holds its links for up to a minute (0033), and the CLI asks again every REHOST_AFTER_MS. */
const OLD_SOCKET_MS = 60_000 + REHOST_AFTER_MS;

/** The seams a test replaces: the signaling client, the peer, its connection class and the timeouts. */
export type SenderSeams = Pick<
  SenderOptions,
  "connect" | "createPeer" | "rtc" | "setupTimeoutMs" | "closeWaitMs"
>;

/**
 * How long close waits for the signaling socket to close. A CLI that exits before the
 * socket's 1000 close frame is out leaves the server a 1006, which keeps an armed attempt's
 * sender side held (0033). Node's WebSocket fires no close while the server never answers the
 * close frame, so the wait has this cap.
 */
export const CLOSE_WAIT_MS = 1000;

/**
 * What the CLI asks the shared controller for beyond the basic transfer: the safety
 * number, and the refusal of an outdated recipient's joiner at its join deadline, which
 * unbinds it while the menu keeps the link hosted. No "restarts": node-datachannel can't
 * restart ICE (rtc.ts), so a drop is a new attempt (0050).
 * parity.test.ts checks the send page against it and the gaps in parity.ts.
 */
export const CLI_CAPABILITIES: readonly Capability[] = ["check", "outdated-refusal"];

export type Sender = {
  /** The one item, or else the bundle of them. Never counts `picks`, or a text or a pick that is asked for. */
  readonly file: { name: string; size: number };
  state(): SenderState;
  /**
   * Adds a recipient and hosts its link. Returns the link's ID, or undefined at the limit. With
   * `request`, it submits to a request link (fidant submit, 0063) and hosts the request's own link.
   */
  add(name: string, request?: Pick<RequestTarget, "link" | "jobKey">): string | undefined;
  /** Stops a recipient's transfer and drops its link. */
  remove(linkId: string): void;
  /** Allows our relay for a link that asks for it; does nothing for one that doesn't ask. */
  allow(linkId: string): void;
  /**
   * The sender's verdict on `number`, the safety number the menu showed; does nothing without an
   * open check, or when the link's connection reported another number or none yet.
   */
  confirm(linkId: string, matches: boolean, number: string): void;
  /**
   * Ends every connection and closes the signaling socket. Resolves once the socket has closed
   * and the relay addresses are released, or after CLOSE_WAIT_MS if they aren't, so a caller can
   * exit after it. Never rejects. A second call returns the same promise.
   */
  close(): Promise<void>;
};

/** True once there is a recipient and every one has the file. */
export function allDelivered(state: SenderState): boolean {
  return state.recipients.length > 0 && state.recipients.every((r) => r.status === "delivered");
}

/**
 * The peer connection class for one connection. Given `rtc`, peer.ts makes a
 * sender's connection with STUN only and adds TURN after a stall by restarting
 * ICE, which node-datachannel can't do. The reducer gives a start effect TURN
 * servers only for a link with a grant, whose attempt exists because the
 * direct route failed, so that connection gets them from the start.
 */
function rtcFor(
  base: typeof RTCPeerConnection,
  iceServers: RTCIceServer[],
): typeof RTCPeerConnection {
  if (!hasTurn(iceServers)) {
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

/** What the CLI logs when a request's form differs from the one it answered on an earlier attempt. */
export const FORM_CHANGED =
  "The request's form changed since it was first shown, so nothing more was sent. Open the request link in a browser to submit.";

/** "a file" for one, "2 files" for more, nothing for none. */
const counted = (n: number, one: string, more: string): string[] =>
  n === 0 ? [] : [n === 1 ? `a ${one}` : `${n} ${more}`];

/** "a, b and c". */
const listed = (parts: readonly string[]) => parts.join(", ").replace(/, ([^,]*)$/, " and $1");

/** Which --pick a problem is about. A form has at most MAX_FIELDS choices. */
const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth".split(" ");

/**
 * Why a request's form can't be answered with what this run sends, or undefined when it can
 * (0129, 0130): `files` file fields and `texts` text fields, or at least one text field when
 * `texts` is Infinity, one fitting value in `picks` per choice field, or any number of them when
 * the CLI can ask ("asked"), and for a group request files of at most MAX_GROUP_FILES_BYTES
 * (`size`: their bytes in all, 0116 point 5). It gives kinds, counts and which --pick is wrong,
 * never a label, an option or a pick: it may go to a CI job's log.
 */
export function formProblem(
  fields: readonly Field[],
  files: number,
  texts: number,
  group = false,
  size = 0,
  picks: readonly string[] | "asked" = [],
): string | undefined {
  // A newer page may ask for more than MAX_FIELDS (decodeFields), and this CLI doesn't know how many
  // a newer CLI takes: the count and the limit are all it says.
  if (fields.length > MAX_FIELDS) {
    return `This request asks for ${fields.length} fields, more than the ${MAX_FIELDS} this CLI can fill, so open the request link in a browser.`;
  }
  const count = (kind: Field["kind"]) => fields.filter((f) => f.kind === kind).length;
  const fileFields = count("file");
  const textFields = count("text");
  const choices = fields.filter((f) => f.kind === "choice");
  // First, since no command sends these files. Another number of files may fit the cap.
  if (group && size > MAX_GROUP_FILES_BYTES && fileFields === files) {
    return "This group request takes up to 32 MiB of files, and this is more. To send it, ask the requester for a request link for one person.";
  }
  const textsFit = texts === Number.POSITIVE_INFINITY ? textFields > 0 : textFields === texts;
  const picksFit = picks === "asked" || picks.length === choices.length;
  if (fileFields !== files || !textsFit || !picksFit) {
    const asks = listed([
      ...counted(fileFields, "file", "files"),
      ...counted(textFields, "text", "texts"),
      ...counted(choices.length, "pick from a list", "picks from a list"),
    ]);
    // A run that can ask for the picks isn't told of --pick, which would leave them in the shell's
    // history (0130). That takes a terminal.
    const asksPicks = choices.length > 0 && picks === "asked";
    const how = listed([
      ...(fileFields === 1 ? ["the file"] : []),
      ...(fileFields > 1 ? [`the ${fileFields} files in the order it asks for them`] : []),
      ...(textFields > 0 ? ["--secret"] : []),
      ...(choices.length === 1 && !asksPicks ? ['--pick "<option>"'] : []),
      ...(choices.length > 1 && !asksPicks
        ? ['one --pick "<option>" for each list in the order it asks for them']
        : []),
    ]);
    // A pipe fills one text only (0129 point 3).
    const where = textFields > 1 || asksPicks ? "on a terminal " : "";
    return `This request asks for ${asks}. Run fidant submit ${where}with ${how || "only the request link"}, or open the request link in a browser.`;
  }
  const wrong = (picks === "asked" ? [] : picks).flatMap((value, i) => {
    const picked = givenAnswer(choices[i] as ChoiceField, value);
    return "problem" in picked ? [`The ${ORDINALS[i]} --pick ${picked.problem}. `] : [];
  });
  if (wrong.length > 0) {
    return `${wrong.join("")}Correct that and run fidant submit again, or open the request link in a browser.`;
  }
  return undefined;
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
  const check = options.check ?? false;
  // A secret is the page's in-memory File; a file is read where it lies (path-source.ts).
  const opened: PathSource[] = [];
  try {
    for (const path of options.paths ?? []) {
      opened.push(await openPathSource(path));
    }
  } catch (error) {
    await Promise.all(opened.map((source) => source.close()));
    throw error;
  }
  const secrets = (options.texts ?? []).map(secretFile);
  const items: FileSource[] = [...opened, ...secrets];
  const given = options.picks ?? [];
  let closing: Promise<void> | undefined;
  let fileGone = false;
  const lose = () => {
    if (fileGone || closing) {
      return;
    }
    fileGone = true;
    log(
      "A file changed or went away, so it can't be sent any more. Links that haven't got it no longer work; run the CLI again.",
    );
    controller.fileLost();
  };
  const hashing = new AbortController();
  const from = options.from ?? "";
  /**
   * The payload that sends `items` as one bundle, made and hashed once, when first sent, to a
   * link and to a request alike (0114).
   */
  const sending = (items: readonly FileSource[]): (() => SendPayload) => {
    // The bundle reads each file through its own slices, so a lost file still fails its reads.
    const item = bundleSource(items);
    // A lone secret keeps to one CHUNK, its bundle too, as on the page.
    const loneSecret = items.length === 1 && items[0]?.type === TEXT_TYPE;
    let payload: SendPayload | undefined;
    return () => {
      if (payload) {
        return payload;
      }
      // Hashes the same source that sendFile reads, so END carries the hash of the bytes sent.
      const sha256 = hashSource(item, hashing.signal);
      // Rejections also surface through sendFile; this keeps an early one from being unhandled.
      sha256.catch(() => {
        if (!hashing.signal.aborted) {
          lose();
        }
      });
      payload = {
        file: watchReads(item, lose),
        sha256,
        from,
        ...(loneSecret && { minChunkBytes: MAX_TEXT_BYTES }),
      };
      return payload;
    };
  };
  const bundled = sending(items);
  const only = items.length === 1 ? items[0] : undefined;

  // The request's form as it first came, which a later attempt must bring again, and its answer,
  // made once. `rehost` adds the request's link again.
  let form: Field[] | undefined;
  let formGroup = false;
  let answer: Promise<SendPayload> | undefined;
  let rehost = () => {};
  /** Asks a person for a field's answer, or undefined when the run was given it. */
  const asker = (field: Field): (() => Promise<string>) | undefined => {
    const { askText, askPick } = options;
    if (field.kind === "text" && askText) {
      return () => askText(field.label, hashing.signal);
    }
    if (field.kind === "choice" && given.length === 0 && askPick) {
      return () => askPick(field, hashing.signal);
    }
    return undefined;
  };
  /**
   * The payload of the run's items in the form's order (0109 point 2), its texts and picks asked
   * for one at a time where they aren't given. formProblem has checked the counts and the picks.
   */
  const fill = async (fields: readonly Field[]): Promise<SendPayload> => {
    const files = [...opened];
    const texts = [...secrets];
    const picks = [...given];
    const answers: FileSource[] = [];
    for (const field of fields) {
      const ask = asker(field);
      if (ask) {
        answers.push(secretFile(await ask()));
        // The sender may have closed since: then nothing more is asked for, read or hosted.
        hashing.signal.throwIfAborted();
      } else if (field.kind === "choice") {
        const picked = givenAnswer(field, picks.shift() as string) as { text: string };
        answers.push(secretFile(picked.text));
      } else {
        answers.push((field.kind === "file" ? files : texts).shift() as FileSource);
      }
    }
    return sending(answers)();
  };
  /** Sends nothing: the attempt ends when the caller removes the link or closes. */
  const nothing = (signal: AbortSignal) =>
    new Promise<never>((_, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
      }
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  // Whether this connection's FORM asks to show the number, and whether the sender said that one matches.
  let numberAsked = false;
  let numberMatched = false;
  let withheldSaid = false;
  let withheld: ReturnType<typeof setTimeout> | undefined;
  const onForm = async (
    linkId: string,
    fields: Field[],
    signal: AbortSignal,
    group: boolean,
    requester: string,
    check: FormCheck,
  ): Promise<SendPayload> => {
    numberAsked = check.asked;
    if (!form) {
      form = fields;
      formGroup = group;
      if (requester) {
        options.onRequester?.(requester);
      }
      // Before a refusal too, so a person sees which file goes where, but not for a form over the
      // cap, which no one fills here.
      if (fields.length <= MAX_FIELDS) {
        for (const f of fields) {
          options.onLabel?.(`${f.label} (${f.kind})`);
        }
      }
    }
    // As the submit page: the same fields in a form of another kind of link are another form.
    const problem =
      !sameFields(form, fields) || group !== formGroup
        ? FORM_CHANGED
        : formProblem(
            fields,
            opened.length,
            options.askText ? Number.POSITIVE_INFINITY : secrets.length,
            group,
            opened.reduce((n, f) => n + f.size, 0),
            given.length === 0 && options.askPick ? "asked" : given,
          );
    if (problem) {
      log(problem);
      options.onFormProblem?.(linkId);
      return nothing(signal);
    }
    const { askNumber } = options;
    if (askNumber) {
      if (group) {
        options.onUnchecked?.(linkId, "no-number");
        return nothing(signal);
      }
      await check.matched((number) => {
        void askNumber(number, signal).then((same) => {
          if (same) {
            controller.confirm(linkId, true, number);
          } else if (same === false) {
            options.onUnchecked?.(linkId, "differs");
          }
        });
      });
      numberMatched = true;
    }
    if (!answer) {
      answer = fill(fields);
      if (group && fields.some(asker)) {
        // Others can submit while someone answers (0108 point 5). This attempt ends here.
        controller.remove(linkId);
        answer.then(
          () => rehost(),
          () => {},
        );
      }
    }
    return answer;
  };

  const connect = options.connect ?? connectSignaling;
  const createPeer = options.createPeer ?? createSenderPeer;
  const baseRtc = options.rtc ?? NodeRTC;
  const closeWaitMs = options.closeWaitMs ?? CLOSE_WAIT_MS;
  const signaling = connect({ url: options.signalingUrl, relayUrls: options.relayUrls });

  const nameOf = (linkId: string) =>
    findRecipient(controller.state(), linkId)?.name || "The recipient";

  const server = serverLines(log);
  // The first socket can hang without closing.
  server.waiting();
  // When a socket that held a link was last lost, and since when the open one holds its links.
  let lostAt = Number.NEGATIVE_INFINITY;
  let heldFrom = Number.POSITIVE_INFINITY;
  let refusalSaid = "";
  /** Says who may hold a refused link, once per lost connection: the server doesn't say which (0215). */
  const refused = () => {
    const other = options.onRefused && Date.now() - lostAt > OLD_SOCKET_MS;
    // No answer to the next `host` means the server took it.
    heldFrom = Date.now() + REHOST_AFTER_MS;
    const line = other
      ? "The server holds this request for another connection, most likely another sender. Waiting in case it lets it go…"
      : options.onRefused
        ? "The server holds this request for another connection: the one this CLI lost, or another sender. If it's the one this CLI lost, that should pass by itself within about a minute: keep the CLI running."
        : "The server holds at least one of your links for another connection: the one this CLI lost, or someone else who has the link. If it doesn't pass within about a minute, stop the CLI and send again with a new link.";
    if (line !== refusalSaid) {
      refusalSaid = line;
      log(line);
    }
    if (other) {
      options.onRefused?.();
    }
  };
  const onEvent = (event: SenderEvent) => {
    switch (event.type) {
      case "timeout":
        log(`${nameOf(event.linkId)}: the connection did not open in time.`);
        break;
      case "peer-closed":
        log(
          `${nameOf(event.linkId)}: the connection closed (${event.reason}${event.name ? `, ${event.name}` : ""}).`,
        );
        break;
      case "server-error":
        if (event.code === "already-hosted") {
          refused();
          break;
        }
        log(`The server reported an error: ${event.code}.`);
        break;
      case "check-number":
        // Only forwarded: the sender never logs it. fidant submit prints a request's (0120).
        if (!form || (numberAsked && (numberMatched || !options.askNumber))) {
          options.onCheckNumber?.(event.linkId, event.number);
        }
        break;
      case "number-withheld":
        // As the submit page: an answer that was taken goes on within TAKE_MS, and needs no number.
        clearTimeout(withheld);
        if (numberAsked && !withheldSaid) {
          withheld = setTimeout(() => {
            if (findRecipient(controller.state(), event.linkId)?.status !== "offered") {
              return;
            }
            withheldSaid = true;
            log(
              `No more safety numbers: this run has had ${CHECK_ATTEMPTS} connections, and every new number gives someone in between another chance. If the person who asked still needs to compare, press Ctrl-C and run fidant submit again.`,
            );
          }, TAKE_MS);
        }
        break;
      case "socket-open":
        heldFrom = Date.now();
        server.back();
        break;
      case "socket-closed":
        if (!event.byClient) {
          server.lost();
          if (Date.now() >= heldFrom && controller.state().recipients.length > 0) {
            lostAt = Date.now();
            refusalSaid = "";
          }
          heldFrom = Number.POSITIVE_INFINITY;
        }
        break;
      default:
        break;
    }
  };

  const controller = createSenderController({
    signaling,
    origin,
    payload: bundled,
    onForm,
    // As the page with its relay box unticked; the run's choice answers the ask at a stall.
    relay: relay ? "on-stall" : "refused",
    asks,
    capabilities: CLI_CAPABILITIES,
    // A granted link's connection gets the TURN servers from the start.
    createPeer: (peerOptions) =>
      createPeer({ ...peerOptions, rtc: rtcFor(baseRtc, peerOptions.iceServers) }),
    ...(options.setupTimeoutMs !== undefined && { setupTimeoutMs: options.setupTimeoutMs }),
    ...(options.rehostAfterMs !== undefined && { rehostAfterMs: options.rehostAfterMs }),
    onChange: (state) => options.onChange?.(state),
    onEvent,
  });

  return {
    file: only
      ? { name: only.name, size: only.size }
      : { name: BUNDLE_NAME, size: bundleSource(items).size },
    state: () => controller.state(),
    add(name, request) {
      if (!request) {
        return controller.add(name, { check });
      }
      rehost = () => void controller.add(name, { request });
      return controller.add(name, { request });
    },
    remove: (linkId) => controller.remove(linkId),
    allow: (linkId) => controller.allow(linkId),
    confirm: (linkId, matches, number) => controller.confirm(linkId, matches, number),
    close() {
      if (closing) {
        return closing;
      }
      hashing.abort();
      clearTimeout(withheld);
      server.done();
      const socketClosed = controller.close();
      for (const source of opened) {
        void source.close();
      }
      closing = new Promise<void>((resolve) => {
        // Not unref'd: it is what keeps the process alive until the close frame is out.
        const cap = setTimeout(resolve, closeWaitMs);
        const done = () => {
          clearTimeout(cap);
          resolve();
        };
        Promise.all([socketClosed, relaysReleased()]).then(done, done);
      });
      return closing;
    },
  };
}
