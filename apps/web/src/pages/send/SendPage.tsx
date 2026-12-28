// The sender page: add files and secrets (each a pasted text that goes as one file), add named
// recipients, share each one's link, and send them to every recipient who opens their link. One
// send holds up to MAX_ITEMS items, all on one link (FID-774, 0189).
//
// The sender controller (@fidant/transfer/sender-controller, shared with the CLI)
// hosts the links, answers the server, runs each connection and sends the file or text; the page
// makes it with every capability, and useSender (lib/use-sender.ts, shared with the submit page)
// runs it, its ask alerts and the trace log. usePrepared (lib/use-prepared.ts, shared the same way)
// bundles and hashes what goes. The page owns what a person sees and does: the items, the forms, the
// relay box, the cards, the safety numbers on screen, the notifications' words, the lost-server
// banner and the dev preview, which runs no controller.
//
// Names, the file or text and link secrets stay in this tab. The server only ever
// gets link IDs, attempt IDs, opaque sealed signals, refusal reasons,
// connection paths and the relay choice, except that an emailed link's one
// `email` message carries its address, its secret and the sender's typed
// name (decision 0012). Recipient names never leave this tab.

import { isAddress, MAX_LINKS, parseHandoffFragment } from "@fidant/protocol";
import { MAX_ITEMS } from "@fidant/transfer/bundle";
import { fileProblem } from "@fidant/transfer/frames";
import type { FileSource } from "@fidant/transfer/send-file";
import { ALL_CAPABILITIES, createSenderController } from "@fidant/transfer/sender-controller";
import { initialSenderState, type SenderState } from "@fidant/transfer/sender-state";
import { MAX_TEXT_LENGTH, textFile } from "@fidant/transfer/text-secret";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "#components/ui/button";
import { AddButton, FileDrop } from "../../components/FileDrop.tsx";
import type { LinkKind } from "../../components/LinkKindToggle.tsx";
import { LostServer } from "../../components/LostServer.tsx";
import { Page } from "../../components/layout.tsx";
import { NameField } from "../../components/NameField.tsx";
import { useNotifyMe } from "../../components/NotifyMe.tsx";
import { BarShell, fileFacts, SmallWindowStatus } from "../../components/PageBar.tsx";
import { focusAfterRemove } from "../../components/RemoveButton.tsx";
import { Step, StepActions } from "../../components/step.tsx";
import { FieldError, Hint, Lede } from "../../components/text.tsx";
import { useI18n } from "../../i18n/I18n.tsx";
import type { Messages } from "../../i18n/site-en.ts";
import { nextChannelCard } from "../../lib/chat.ts";
import type { TransferStatus } from "../../lib/favicon.ts";
import { formatBytes, refusedName, share } from "../../lib/format.ts";
import { fromProblem } from "../../lib/from-problem.ts";
import { keepOpen } from "../../lib/keep-open.ts";
import {
  blocksLoopback,
  type HandedFile,
  type LocalHandoffHandle,
  startLocalHandoff,
  takesHandoff,
  unreachable,
} from "../../lib/local-file.ts";
import { glideTo } from "../../lib/navigate.ts";
import { armSound, notify } from "../../lib/notify.ts";
import { type ActivityLogs, nextSendLogs } from "../../lib/send-activity.ts";
import { useLeaveWarning } from "../../lib/use-leave-warning.ts";
import { type Hash, usePrepared } from "../../lib/use-prepared.ts";
import { useSender } from "../../lib/use-sender.ts";
import { countText } from "./count-text.ts";
import { ConnectionOptions, type RecipientFields, RecipientForm } from "./RecipientForm.tsx";
import { type ChatPost, type CheckView, RecipientList } from "./RecipientList.tsx";
import { SendBarRow } from "./SendBar.tsx";
import { AddedFiles, type Box, HandedQuestion, SecretFields, secretId } from "./what-to-send.tsx";

/** What the page's status region says, kept as data so its text follows a language switch. */
type Cue =
  | { kind: "file"; name: string; size: number }
  | { kind: "files"; count: number; size: number }
  | { kind: "added"; name: string }
  | { kind: "cleared" }
  | null;

// Errors are kept as keys and turned into text in render, so they follow a language switch.
export type ErrorOf<K extends "fromError" | "fileError" | "nameError"> =
  keyof Messages["send"][K] | "";

/** An error under Add file. A refused pick also gives the file's name when it is one of several. */
type FileError =
  | ErrorOf<"fileError">
  | {
      problem: keyof Messages["send"]["fileError"];
      name?: string | undefined;
      noneAdded?: boolean;
    };

/** What the page last reported: its status, and the new send it had cleared up to. */
export type SendReport = { status: TransferStatus; newSend: number };

/**
 * A state the dev panel (src/dev) puts the page in. While one is set the page connects to nothing,
 * and each new one replaces the page's state in place, so the change shows as it would live.
 */
export type SendPreview = {
  file?: FileSource | undefined;
  /** The text in the one secret box, which shows when set. */
  text?: string;
  hash?: Hash;
  sender?: SenderState;
  checks?: Readonly<Record<string, CheckView>>;
  lostServer?: boolean;
  /** The server sends mail, so the form offers the email choice. */
  mail?: boolean;
  useEmail?: boolean;
  /** The link's verification. Defaults to a safety number when email is chosen or the page has `#chat`, else plain. */
  linkKind?: LinkKind;
  from?: string;
  fileError?: FileError;
  /** The file from the CLI that the page asks about. */
  handed?: HandedFile;
  nameError?: ErrorOf<"nameError">;
  fromError?: ErrorOf<"fromError">;
  emailError?: boolean;
  /** The sender clicked Continue, so step 2 shows. Defaults to whether the list has a link. */
  continued?: boolean;
};

/** Whether a key press, not a pointer, made the click. */
const isKeyed = (click: MouseEvent) => click.detail === 0;

const isTooLong = (box: Box) => box.text.length > MAX_TEXT_LENGTH;

let boxCount = 0;
const newBox = (text = ""): Box => ({ key: ++boxCount, text });

/** After a Remove in `list`, focus goes to the Remove now in its place, the one before it, or `fallback`. */
const focusRemove = (list: string, index: number, fallback: string) =>
  requestAnimationFrame(() => {
    const buttons = document.querySelectorAll<HTMLElement>(`#${list} button`);
    (buttons[index] ?? buttons[index - 1] ?? document.getElementById(fallback))?.focus();
  });

/** Whether the middle of `el` shows: on screen, and under neither the header nor the bottom bar. */
function onScreen(el: HTMLElement): boolean {
  const box = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
}

export function SendPage({
  secret,
  chat,
  post,
  onStatus,
  newSend,
  onNewSend,
  preview,
  shown = true,
}: {
  /** The address has `#secret` (0110): while nothing is added, the secret box shows and takes focus. */
  secret?: object | undefined;
  /** The `#chat` marker the page was opened with (lib/chat.ts), or "". With a marker, the toggle starts on the safety number. */
  chat: string;
  /** Where each card can post its link, while the page holds a valid Slack target. */
  post?: ChatPost | undefined;
  /** False while the page sits hidden: its safety-number dialog stays closed. */
  shown?: boolean;
  /**
   * Told "active" while any recipient is unfinished, the same test that guards closing the tab, and
   * "done" once all have the file or text, each time with the new send the page had cleared up to:
   * App reads a report from before a later new send as idle.
   */
  onStatus(report: SendReport): void;
  /**
   * The sender's new sends (App). `count` changes each time the sender starts one: the page then
   * clears itself. `opens` is true while the latest new send's own place shows: the page then
   * takes focus.
   */
  newSend: { count: number; opens: boolean };
  /** "Send a new file or secret": clears the page (App). */
  onNewSend(): void;
  preview?: SendPreview | undefined;
}) {
  const { t, lang } = useI18n();
  // The secret boxes, in the order added. An empty one holds no secret yet. Read through the ref
  // from callbacks.
  const [secrets, setSecrets] = useState<readonly Box[]>(() => (secret ? [newBox()] : []));
  const secretsRef = useRef(secrets);
  // The send page's files, in the order added. Read through the ref from callbacks.
  const [files, setFiles] = useState<FileSource[]>([]);
  const filesRef = useRef<FileSource[]>([]);
  // The last send's items by kind. A lost file clears the page's items while a transfer can still deliver.
  const countsRef = useRef({ files: 0, secrets: 0 });
  // The secret's wording only when no file goes with it.
  const text = secrets.length > 0 && files.length === 0;
  const { file, going, sentFiles, fileSize, hash, preparedRef, prepare, showPrepared } =
    usePrepared();
  const [mail, setMail] = useState(false);
  const startKind: LinkKind = chat ? "check" : "plain";
  const forChat = post?.open ? post.channel : undefined;
  const [channelLinks, setChannelLinks] = useState<ReadonlySet<string>>(new Set());
  const startFields: RecipientFields = {
    linkKind: startKind,
    useEmail: false,
    nameError: "",
    emailError: false,
  };
  const [fields, setFields] = useState(startFields);
  const changeFields = (patch: Partial<RecipientFields>) =>
    setFields((all) => ({ ...all, ...patch }));
  // Each open check's number, by link ID: on screen only, gone with its connection.
  const [checks, setChecks] = useState<Readonly<Record<string, CheckView>>>({});
  const [fileError, setFileError] = useState<FileError>("");
  // "waiting" while the page waits for the file from the CLI, which may wait for the browser's
  // question about reaching this device (FID-671). Then that file, while the page asks whether to
  // take it (decision 0099).
  const [fromCli, setFromCli] = useState<"waiting" | HandedFile | undefined>();
  const [from, setFrom] = useState("");
  const [fromError, setFromError] = useState<ErrorOf<"fromError">>("");
  const [allowRelay, setAllowRelay] = useState(false);
  // Step 2 appears on Continue and stays: its links outlive any later change to step 1.
  const [continued, setContinued] = useState(false);
  const [logs, setLogs] = useState<ActivityLogs>(new Map());
  // Screen readers hear it; focus moves on, so nothing else would say what happened.
  const [cue, setCue] = useState<Cue>(null);

  // Mutable state used from network callbacks, outside render.

  // Set when the first recipient is added; the name field stays locked while anyone is on the list.
  const fromRef = useRef("");

  const { sender, senderRef, showSender, controllerRef, lostServer, setLostServer, traces, trace } =
    useSender({
      live: !preview,
      connect: (wired) =>
        createSenderController({
          ...wired,
          capabilities: ALL_CAPABILITIES,
          payload: () => preparedRef.current && { ...preparedRef.current, from: fromRef.current },
        }),
      onState: (state, action, previous) => {
        const at = Date.now();
        setLogs((all) => nextSendLogs(all, previous, state, action, at));
      },
      onDelivered: ({ recipients }) => {
        trace({ t: "delivered", ...countsRef.current });
        const done = recipients.filter((r) => r.status === "delivered").length;
        const all = done === recipients.length;
        // Only fixed text and counts: the system keeps a notification outside the page.
        notify(
          all ? t.send.doneTitle : t.send.delivered,
          all ? `${t.send.allDone}. ${t.send.closeTab}.` : t.send.summary(done, recipients.length),
        );
      },
      onEvent: (event) => {
        switch (event.type) {
          case "connection-closed":
            setChecks((all) => {
              if (!Object.hasOwn(all, event.linkId)) {
                return all;
              }
              const { [event.linkId]: _closed, ...rest } = all;
              return rest;
            });
            break;
          case "check-number":
            setChecks((all) => ({ ...all, [event.linkId]: { number: event.number } }));
            break;
          case "hello":
            setMail(event.mail);
            break;
          default:
            break;
        }
      },
      ask: { title: t.send.askTitle, body: t.send.askBody },
    });

  const onCheck = (linkId: string, matches: boolean, number: string) => {
    controllerRef.current?.confirm(linkId, matches, number);
    setChecks((all) => {
      const view = all[linkId];
      return view?.number === number ? { ...all, [linkId]: { ...view, said: matches } } : all;
    });
  };

  const onLater = (linkId: string, later: boolean) =>
    setChecks((all) => {
      const view = all[linkId];
      return view ? { ...all, [linkId]: { ...view, later } } : all;
    });

  useEffect(() => {
    if (!preview) {
      return;
    }
    const state = preview.sender ?? initialSenderState;
    showSender(state);
    showPrepared(preview.file, preview.hash);
    filesRef.current = preview.file && preview.text === undefined ? [preview.file] : [];
    setFiles(filesRef.current);
    setChecks(preview.checks ?? {});
    setLostServer(preview.lostServer ?? false);
    setMail(preview.mail ?? false);
    setFields({
      linkKind: preview.linkKind ?? (preview.useEmail ? "check" : startKind),
      useEmail: preview.useEmail ?? false,
      nameError: preview.nameError ?? "",
      emailError: preview.emailError ?? false,
    });
    setFrom(preview.from ?? "");
    setFileError(preview.fileError ?? "");
    setFromCli(preview.handed);
    setFromError(preview.fromError ?? "");
    setBoxes(preview.text === undefined ? [] : [newBox(preview.text)]);
    setContinued(preview.continued ?? state.recipients.length > 0);
  }, [preview]);

  // The file the CLI handed over, while it is one of the page's files. Let go of, so the
  // CLI stops, as soon as it no longer is: removed, cleared or a new send (decision 0085). The
  // page closing lets go of it through the handoff's own close.
  const heldRef = useRef<HandedFile | undefined>(undefined);

  const setBoxes = (boxes: readonly Box[]) => {
    secretsRef.current = boxes;
    setSecrets(boxes);
  };

  /**
   * The send page's items: `next` as its files, in order, then the text of each box that has one. A
   * text too long to send holds the whole send back, as it held back a secret sent alone.
   */
  const setItems = (next: FileSource[], boxes = secretsRef.current) => {
    if (heldRef.current && !next.includes(heldRef.current)) {
      heldRef.current.close();
      heldRef.current = undefined;
    }
    filesRef.current = next;
    setFiles(next);
    setBoxes(boxes);
    const texts = boxes.flatMap((box) => textFile(box.text) ?? []);
    const items = boxes.some(isTooLong) ? [] : [...next, ...texts];
    if (items.length > 0) {
      countsRef.current = { files: next.length, secrets: texts.length };
    }
    if (items.length > 0 && senderRef.current.fileLost) {
      // A file after a lost one: the page showed no picker while links existed, so none are left.
      // The relay box keeps its tick, so the relay follows it.
      controllerRef.current?.reset(allowRelay ? "allowed" : "refused");
    }
    // ponytail: every change, each key in a secret box included, hashes the whole send again,
    // files and all; hash at Continue instead if large files make typing slow.
    prepare(items, items.length === 1 && texts.length === 1, loseFile);
  };

  /**
   * Focus after the next render, which may take away or turn off what has it. After an add, `byKey`
   * or not, it goes to Continue only if that is on screen, so the page stays still. Any other focus
   * lost, and a keyboard user's, goes to the first of Add file, Continue and the first secret box that is
   * on, and scrolls there unless a pointer added.
   */
  const keepFocus = (byKey?: boolean) => {
    const focused = document.activeElement;
    const top = scrollY;
    const added = byKey !== undefined;
    requestAnimationFrame(() => {
      if (added) {
        // Undoes scroll anchoring, which follows the shrinking boxes past the new rows.
        scrollTo(0, top);
        if (scrollY < top - 1) {
          // The page is too short for that now.
          document.querySelector("#files li:last-child")?.scrollIntoView({ block: "nearest" });
        }
      }
      const on = (id: string) => document.querySelector<HTMLElement>(`#${id}:enabled`);
      const next = on("continue");
      const shown = added && next && onScreen(next);
      if (shown || byKey || !focused?.isConnected || focused.matches(":disabled")) {
        const target = shown ? next : (on("file") ?? next ?? on("text"));
        target?.focus({ preventScroll: true });
        if (!shown && byKey !== false) {
          // Add file often has focus already, and focusing it again shows nothing.
          target?.scrollIntoView({ block: "nearest" });
        }
      }
    });
  };

  /**
   * Takes chosen files, from the picker or the CLI, after the send's files. A pick is taken whole
   * or refused whole, with an error, and a refused one changes nothing. False when refused.
   */
  const choose = (chosen: readonly FileSource[], byKey: boolean): boolean => {
    const next = [...filesRef.current, ...chosen];
    const refused = chosen.find(fileProblem);
    const problem = refused
      ? fileProblem(refused)
      : next.length + secretsRef.current.length > MAX_ITEMS
        ? "tooMany"
        : "";
    if (problem) {
      setFileError({
        problem,
        name: refused && next.length > 1 ? refusedName(refused.name) : undefined,
        noneAdded: chosen.length > 1,
      });
      return false;
    }
    setFileError("");
    if (chosen.length > 0) {
      setItems(next);
    }
    const [first] = chosen;
    setCue(
      !first
        ? null
        : chosen.length === 1
          ? { kind: "file", name: first.name, size: first.size }
          : { kind: "files", count: chosen.length, size: chosen.reduce((n, f) => n + f.size, 0) },
    );
    if (first) {
      keepFocus(byKey);
    }
    return true;
  };

  // No item, an empty picker and no file error.
  const clearItems = () => {
    setItems([], []);
    const input = document.getElementById("file");
    if (input instanceof HTMLInputElement) {
      input.value = "";
    }
    setFileError("");
  };

  /**
   * One of the send page's files can't be read any more. With links, the controller's `fileLost`
   * fails every one that hasn't got it, so the next host leaves them out, and the page lets go of
   * every item, so nobody can be added. Without, the page lets go of this file only, the rest
   * stays its send, and the sender goes back to step 1 to see what is left.
   */
  const loseFile = (lost: FileSource) => {
    if (!filesRef.current.includes(lost)) {
      return;
    }
    // Read before the page lets go of it.
    const handed = lost === heldRef.current;
    const linked = senderRef.current.recipients.length > 0;
    if (linked) {
      controllerRef.current?.fileLost();
      clearItems();
    } else {
      keepFocus();
      setItems(filesRef.current.filter((f) => f !== lost));
      setContinued(false);
      setCue(null);
    }
    if (handed) {
      setFileError(linked ? "localLostLinks" : "localLost");
    } else {
      setFileError(linked ? "pickedLostLinks" : "pickedLost");
    }
  };

  // Adds an empty secret box after the others, unless the last one is still empty, or without `more`
  // when there is one: then it only moves focus. A full send gets the error a pick over it gets.
  const openSecret = (more: boolean) => {
    const last = secretsRef.current.at(-1);
    if (last === undefined || (more && last.text !== "")) {
      if (filesRef.current.length + secretsRef.current.length >= MAX_ITEMS) {
        setFileError("tooMany");
        return;
      }
      dropHandoff();
      setCue(null);
      setFileError("");
      setBoxes([...secretsRef.current, newBox()]);
    }
    // After the render that brings the box.
    requestAnimationFrame(() =>
      document.getElementById(secretId(secretsRef.current.length - 1))?.focus(),
    );
  };

  const removeSecret = (index: number) => {
    setItems(filesRef.current, secretsRef.current.toSpliced(index, 1));
    setFileError("");
    setCue(null);
    focusRemove("secrets", index, "add-secret");
  };

  const removeFile = (index: number) => {
    setItems(filesRef.current.toSpliced(index, 1));
    setFileError("");
    setCue(null);
    focusRemove("files", index, "file");
  };

  // The pending handoff, until the person takes its file (decision 0099). A file they pick, a
  // secret or link they add or a new send wins, and the CLI is told so it stops (decision 0052).
  // Cleared once the handoff ends either way.
  const handoffRef = useRef<LocalHandoffHandle | undefined>(undefined);
  const dropHandoff = () => {
    setFromCli(undefined);
    handoffRef.current?.drop();
    handoffRef.current = undefined;
  };

  // Take the file: it becomes the page's file, and only now does the page read from it.
  const takeHanded = (handed: HandedFile, event: MouseEvent) => {
    // Lost or dropped since this render, or a dev preview.
    if (!handoffRef.current) {
      return;
    }
    handoffRef.current = undefined;
    setFromCli(undefined);
    // Never refused: the page checked the file before it asked, and adding anything since ends the
    // question.
    choose([handed], isKeyed(event));
    heldRef.current = handed;
  };

  // Whether a key press opened the file dialog: `:focus-visible` can't tell while the dialog closes.
  const pickedByKey = useRef(false);
  const onFileChange = (event: Event) => {
    dropHandoff();
    const input = event.currentTarget as HTMLInputElement;
    // Copied first: clearing the input empties its list.
    const picked = Array.from(input.files ?? []);
    // The page lists what it took, so its input stays empty for the next pick.
    choose(picked, pickedByKey.current);
    input.value = "";
  };

  // A file handed over by the CLI (`fidant browser <file>`, lib/local-file.ts), from the address the
  // page loaded with or one opened in the same tab later, which changes only the fragment. The token
  // is single use, so it leaves the address at once.
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    if (preview) {
      return;
    }
    const handles: LocalHandoffHandle[] = [];
    let closed = false;
    let port: number | undefined;
    const readAddress = () => {
      const handoff = shownRef.current ? parseHandoffFragment(location.hash) : undefined;
      if (!handoff) {
        return;
      }
      history.replaceState(history.state, "", location.pathname + location.search);
      if (handoff.port === port && (handoffRef.current || heldRef.current)) {
        // The same address again: a second trade of its token would stop that CLI (0042).
        return;
      }
      const { recipients } = senderRef.current;
      const texts = secretsRef.current.filter((box) => box.text);
      if (filesRef.current.length + texts.length + recipients.length > 0) {
        // Not traded, so the address still works in a new tab.
        setFileError(blocksLoopback() ? "localSafari" : "localNewTab");
        requestAnimationFrame(() =>
          document.getElementById("file-error")?.scrollIntoView({ block: "nearest" }),
        );
        return;
      }
      dropHandoff();
      port = handoff.port;
      const handed = startLocalHandoff(handoff);
      handles.push(handed);
      handoffRef.current = handed;
      const settled = () => {
        if (handoffRef.current === handed) {
          setFromCli(undefined);
          handoffRef.current = undefined;
        }
      };
      setFileError("");
      setFromCli("waiting");
      handed.file.then(
        (taken) => {
          const takes = takesHandoff({
            aborted: handed.dropped || closed,
            hasRecipients: senderRef.current.recipients.length > 0,
            hasFile: !!preparedRef.current,
          });
          // Checked before the page asks, so it never shows a name it refuses.
          const problem = takes ? fileProblem(taken) : "";
          if (!takes || problem) {
            settled();
            if (problem) {
              setFileError(problem);
            }
            // Not taken: tell the CLI, which then stops (decision 0085's point 9).
            handed.drop();
            return;
          }
          // Asks first, because any program on this computer can hand over a file (decision 0099).
          // handoffRef stays set, so whatever else the person does drops the handoff.
          setFromCli(taken);
          // The CLI stopped while the page asked, or while it held the file: reads fail from here on.
          taken.onLost(() => {
            if (handoffRef.current === handed) {
              keepFocus();
              settled();
              setFileError("localLost");
            } else {
              loseFile(taken);
            }
          });
          // To the question, not a button, and never away from a field the person types in.
          requestAnimationFrame(() => {
            if (document.activeElement === document.body) {
              document.getElementById("handed-title")?.focus();
            }
          });
        },
        (error: unknown) => {
          settled();
          if (!handed.dropped && !closed) {
            setFileError(
              blocksLoopback() ? "localSafari" : unreachable(error) ? "localBlocked" : "local",
            );
          }
        },
      );
    };
    readAddress();
    addEventListener("popstate", readAddress);
    return () => {
      removeEventListener("popstate", readAddress);
      closed = true;
      for (const handed of handles) {
        handed.close();
      }
    };
  }, []);

  /** Checks the sender's name as the first link locks it. False, with the field focused, if it can't go. */
  const lockFrom = () => {
    const typed = from.trim();
    // What goes and, on a link, each item in it.
    const items = [
      file,
      ...filesRef.current,
      ...secretsRef.current.map((box) => textFile(box.text)),
    ];
    const problem = fromProblem(typed, items);
    setFromError(problem);
    if (problem) {
      document.getElementById("from")?.focus();
      return false;
    }
    fromRef.current = typed;
    return true;
  };

  const onAdd = (event: Event) => {
    event.preventDefault();
    dropHandoff();
    // A click or a key press: from here on the page may beep when a link needs an answer.
    armSound();
    const form = event.currentTarget as HTMLFormElement;
    const input = form.elements.namedItem("name") as HTMLInputElement | null;
    const listed = senderRef.current.recipients;
    const name = forChat
      ? nextChannelCard(
          forChat,
          listed.map((r) => r.name),
        )
      : (input?.value.trim() ?? "");
    if (!name) {
      changeFields({ nameError: "missing" });
      input?.focus();
      return;
    }
    if (listed.some((r) => r.name === name)) {
      changeFields({ nameError: "taken" });
      input?.focus();
      return;
    }
    changeFields({ nameError: "" });
    const emailInput = form.elements.namedItem("email") as HTMLInputElement | null;
    const email = emailInput?.value.trim() ?? "";
    // The field exists only once the sender opted in to email, and then it needs a real address.
    if (emailInput && !isAddress(email)) {
      changeFields({ emailError: true });
      emailInput?.focus();
      return;
    }
    if (listed.length === 0) {
      if (!lockFrom()) {
        return;
      }
      // An empty box sends nothing: gone, the numbers left are the ones the recipient sees.
      setBoxes(secretsRef.current.filter((box) => box.text));
    }
    const linkId = controllerRef.current?.add(name, {
      check: fields.linkKind === "check",
      ...(email && { email: { to: email, from: fromRef.current, lang } }),
    });
    if (linkId && forChat) {
      setChannelLinks((s) => new Set(s).add(linkId));
    }
    form.reset();
    input?.focus();
    // Focus stays for the next name and a new card isn't announced, so the page's status says it came.
    setCue({ kind: "added", name });
    // Only the first card: a longer list would take the name field off the screen.
    if (listed.length === 0) {
      requestAnimationFrame(() =>
        document.querySelector("#recipients li")?.scrollIntoView({
          block: "nearest",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        }),
      );
    }
  };

  const onRemove = (linkId: string) => {
    const keys = senderRef.current.recipients.map((r) => r.linkId);
    controllerRef.current?.remove(linkId);
    focusAfterRemove(keys, linkId, forChat ? "add" : "recipient-name");
  };

  // "Send a new file or secret", offered once every link has delivered, so nothing on its way is cut
  // off, clears this page. Like Remove on every card: each link stops being hosted. The name stays,
  // now unlocked.
  const startOver = () => {
    dropHandoff();
    const hadRecipients = senderRef.current.recipients.length > 0;
    // Back to its default, unticked (decision 0036): the reset re-hosts a page that still hosted
    // links with the relay refused again. A page that hosts none sends nothing: its next link
    // carries the setting.
    setAllowRelay(false);
    const controller = controllerRef.current;
    if (controller) {
      controller.reset();
    } else {
      // A dev preview has no controller, and its "New send" still clears the list.
      showSender(initialSenderState);
    }
    if (hadRecipients) {
      trace({ t: "new-transfer" });
    }
    setChecks({});
    clearItems();
    setFields(startFields);
    setFromError("");
    notifyMe.clear();
    setContinued(false);
    setCue({ kind: "cleared" });
  };
  // The page a new send opened glides to its top and focuses its file picker.
  const takeFocus = () => {
    // After the render that brings back the picker and drops step 2, and after App has moved
    // focus to the page's heading. Preact runs App's effects in a task it queues from the next frame,
    // from a frame callback asked for before this one, so a task queued from this one comes after.
    requestAnimationFrame(() =>
      setTimeout(() => {
        const top = document.getElementById("choose");
        if (top) {
          glideTo(top, document.getElementById("file"));
        }
      }),
    );
  };
  // Only a new send after the page mounted clears it: a page that mounts during one has nothing to
  // clear. Before paint, so the old send never shows for a frame after the click. The page takes
  // focus only on that new send's place.
  const [cleared, setCleared] = useState(newSend.count);
  useLayoutEffect(() => {
    if (newSend.count !== cleared) {
      setCleared(newSend.count);
      startOver();
    }
    if (newSend.opens) {
      takeFocus();
    }
  }, [newSend.count, newSend.opens]);

  // Step 1's input locks with the first link.
  const hasRecipients = sender.recipients.length > 0;
  const fileStatus =
    !text && (hash.status === "preparing" || hash.status === "failed") ? hash.status : undefined;
  const tooLong = secrets.some(isTooLong);
  const canContinue = !!file && !tooLong && !hasRecipients;
  // The send page's items fill MAX_ITEMS, an empty secret box counting as one.
  const itemsFull = files.length + secrets.length >= MAX_ITEMS;
  const full = sender.recipients.length >= MAX_LINKS;
  const unfinished = sender.recipients.some((r) => r.status !== "delivered");
  // Closing the tab ends every transfer and drops a typed secret, which is saved nowhere (0250).
  const typed = !hasRecipients && secrets.some((box) => box.text);
  useLeaveWarning(!preview && (unfinished || typed));
  // `#secret` in the address (a Slack reply or a link within the app) opens the box and focuses it,
  // unless links exist already. After App has moved focus to the page's heading, as takeFocus.
  useEffect(() => {
    if (secret && senderRef.current.recipients.length === 0) {
      // Each navigation to the anchor opens the first box, as Add secret does.
      openSecret(false);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const frame = requestAnimationFrame(() => {
        timer = setTimeout(() => document.getElementById("text")?.focus());
      });
      return () => {
        cancelAnimationFrame(frame);
        clearTimeout(timer);
      };
    }
  }, [secret]);
  const delivered = sender.recipients.filter((r) => r.status === "delivered").length;
  const allDone = hasRecipients && !unfinished;
  const someDelivered = delivered > 0;
  // Every link counts the same: a delivered one as 1, one on its way as the part that has gone.
  const progress =
    sender.recipients.reduce(
      (sum, r) =>
        sum +
        (r.status === "delivered"
          ? 1
          : r.status === "receiving"
            ? share(r.bytesSent, fileSize)
            : 0),
      0,
    ) / Math.max(sender.recipients.length, 1);
  const status: TransferStatus = unfinished ? "active" : allDone ? "done" : "idle";
  // The page is the only writer of its status: App never sets it. Each report carries the new send
  // this render had cleared up to, taken from render state, never from a ref read inside the
  // effect, so even if the effect ran in the render where App bumps the count, it would report the
  // old one and App would read it as idle.
  useEffect(() => {
    onStatus({ status, newSend: cleared });
    return () => onStatus({ status: "idle", newSend: cleared });
  }, [onStatus, status, cleared]);
  // The added link, until it is opened, posted or removed: after that the card says more than the cue.
  const added =
    cue?.kind === "added" &&
    sender.recipients.find((r) => r.name === cue.name && r.status === "waiting" && !r.ask);
  useEffect(() => {
    if (cue?.kind === "added" && !added) {
      setCue(null);
    }
  }, [cue, added]);
  // Asked only once there is a link to wait for.
  const notifyMe = useNotifyMe("notify", hasRecipients);
  const barText = (count: string) =>
    unfinished ? `${count}. ${keepOpen(t)}.` : `${t.send.allDone}. ${t.send.closeTab}.`;
  // The trace drawer's facts: a lone file's own, or what goes.
  const about = (secrets.length === 0 && files.length === 1 && files[0]) || file;
  // Before the first link the bar names the open step, as its label and heading do.
  const title = post ? t.send.chat.title(post.channel) : t.send.title;
  const peopleHeading = forChat ? t.send.chat.heading(forChat) : t.send.peopleHeading;
  const stepText = continued
    ? `${t.send.step(2, 2)}: ${peopleHeading}`
    : `${t.send.step(1, 2)}: ${title}`;
  // Step 2's explanation says what the hint would say before anything goes wrong, so the hint only reports problems.
  const recipientHint = !file
    ? tooLong
      ? t.secret.tooLong
      : text
        ? t.secret.first
        : hasRecipients
          ? undefined
          : t.send.fileFirst
    : full
      ? t.send.full(MAX_LINKS)
      : undefined;
  const wasChat = useRef(forChat !== undefined);
  useEffect(() => {
    if (wasChat.current && !forChat && document.activeElement?.id === "add") {
      document.getElementById("recipient-name")?.focus();
    }
    wasChat.current = forChat !== undefined;
  }, [forChat]);
  const goToRecipients = () => {
    setFileError("");
    setContinued(true);
    // The frame comes after the render that adds step 2.
    requestAnimationFrame(() => {
      const target = document.getElementById("recipients");
      if (target) {
        glideTo(target, document.getElementById(forChat ? "add" : "recipient-name"));
      }
    });
  };

  // The file the page asks about, if any.
  const asked = fromCli === "waiting" ? undefined : fromCli;

  // The add boxes are large only while the page is empty. A page with links isn't, even once a lost
  // file has taken its items.
  const compact = files.length > 0 || secrets.length > 0 || hasRecipients;
  // The added files are listed above it, so it never shows one. It stays, off, while the list locks
  // the items or they are full, so nothing moves.
  const off = hasRecipients || itemsFull;
  const addFileBox = (
    <FileDrop
      id="file"
      action={t.send.addFile}
      input={{
        multiple: true,
        disabled: off,
        onClick: (event) => {
          pickedByKey.current = isKeyed(event);
        },
        onDrop: () => {
          pickedByKey.current = false;
        },
        onChange: onFileChange,
      }}
      errorId={fileError ? "file-error" : undefined}
      compact={compact}
    >
      {/* Rendered with the box, empty, so the note is announced when it appears; it waits for
          the browser's question about this device (FID-671). */}
      <p class="m-0" role="status">
        {fromCli === "waiting" && !file && !fileError && (
          // A span: Hint is a paragraph, and this sits in the status paragraph.
          <span class="block px-4 pb-6 text-center text-[0.9rem] text-muted-foreground">
            {t.send.fromCommand}
          </span>
        )}
      </p>
    </FileDrop>
  );

  return (
    <Page full banner={lostServer && <LostServer shown={shown}>{t.send.lostServer}</LostServer>}>
      <Step id="choose" n={1} of={2} heading={title} headingId="send-title">
        {post && <p class="m-0 text-muted-foreground">{post.workspace}</p>}
        <Lede>{t.send.lede}</Lede>

        {/* It locks with the item once a link exists, so it belongs to this step. */}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (canContinue) {
              goToRecipients();
            }
          }}
        >
          <NameField
            id="from"
            class="mt-8"
            value={from}
            error={fromError && t.send.fromError[fromError]}
            hint={mail ? `${t.send.fromHint} ${t.send.fromHintEmail}` : t.send.fromHint}
            locked={hasRecipients}
            onInput={(value) => {
              setFrom(value);
              setFromError("");
            }}
          />
        </form>
        {files.length > 0 && (
          <AddedFiles files={files} locked={hasRecipients} onRemove={removeFile} />
        )}
        {secrets.length > 0 && (
          <SecretFields
            secrets={secrets}
            locked={hasRecipients}
            onInput={(index, value) => {
              const { key } = secretsRef.current[index] as Box;
              setItems(filesRef.current, secretsRef.current.with(index, { key, text: value }));
            }}
            onRemove={removeSecret}
          />
        )}
        <HandedQuestion
          asked={asked}
          onTake={takeHanded}
          onOther={() => {
            dropHandoff();
            document.getElementById("file")?.focus();
          }}
        />
        {/* Below the added items, side by side, or stacked on a narrow screen. Off while the list
            locks the items or they are full, and still there, so step 1 keeps its height and nothing
            below it moves. */}
        <div class="mt-8 mb-6 grid gap-4 sm:grid-cols-2">
          {addFileBox}
          <AddButton
            id="add-secret"
            icon="key"
            compact={compact}
            disabled={off}
            onClick={() => openSecret(true)}
          >
            {t.send.addSecret}
          </AddButton>
        </div>
        {fileError && (
          <FieldError id="file-error" role="alert">
            {typeof fileError === "string" ? (
              t.send.fileError[fileError]
            ) : (
              <>
                {fileError.name && (
                  <>
                    <bdi class="wrap-anywhere">{fileError.name}</bdi>:{" "}
                  </>
                )}
                {t.send.fileError[fileError.problem]}
                {fileError.noneAdded && ` ${t.send.noneAdded}`}
              </>
            )}
          </FieldError>
        )}
        <StepActions>
          <Button id="continue" disabled={!canContinue} onClick={goToRecipients}>
            {t.send.continue}
          </Button>
        </StepActions>
        {(file || text || hasRecipients) && (
          // Always there: the file's status, then the lock's hint. All share a grid cell and the
          // hidden ones keep their space, so none moves the page (see SwapLabel). While only some links
          // have delivered neither hint is true: those have no Remove, and the bar's button isn't there
          // yet. Its first line sits in the gap above step 2.
          <Hint class="mt-2 -mb-[calc(0.5rem+1lh)] grid">
            <span
              class={`col-start-1 row-start-1 ${hasRecipients && !fileStatus && !someDelivered ? "" : "invisible"}`}
            >
              {t.send.locked}
            </span>
            <span class={`col-start-1 row-start-1 ${allDone ? "" : "invisible"}`}>
              {t.send.lockedDone}
            </span>
            {fileStatus === "preparing" && (
              <span class="col-start-1 row-start-1" role="status">
                {t.send.preparing}
              </span>
            )}
            {fileStatus === "failed" && (
              <span class="col-start-1 row-start-1 text-destructive" role="alert">
                {t.send.readFailed}
              </span>
            )}
          </Hint>
        )}
      </Step>

      {continued && (
        <Step
          id="recipients"
          n={2}
          of={2}
          heading={peopleHeading}
          headingId="recipients-heading"
          lede={forChat ? t.send.chat.lede(forChat) : t.send.peopleLede}
          last
          active
        >
          {post && !forChat && <Lede>{t.send.chat.closed}</Lede>}
          <RecipientForm
            fields={fields}
            onChange={changeFields}
            onSubmit={onAdd}
            forChat={forChat}
            mail={mail}
            off={!file || full}
            problem={recipientHint}
          />
          {(unfinished || allDone) && (
            <SmallWindowStatus>{barText(countText(t, sender.recipients))}</SmallWindowStatus>
          )}
          <RecipientList
            recipients={sender.recipients}
            logs={logs}
            fileSize={fileSize}
            onRemove={onRemove}
            onAllow={(linkId) => controllerRef.current?.allow(linkId)}
            checks={checks}
            onCheck={onCheck}
            onLater={onLater}
            visible={shown}
            chat={chat !== ""}
            post={post}
            channelLinks={channelLinks}
            onPosting={() => setCue(null)}
          />
          <ConnectionOptions
            allowRelay={allowRelay}
            onChange={(allow) => {
              setAllowRelay(allow);
              // Ticking it answers every open ask, so no recipient is left waiting.
              controllerRef.current?.setRelay(allow);
            }}
            // Only a secret alone hides its size from the relay.
            text={text && secrets.filter((box) => box.text).length <= 1}
          />
        </Step>
      )}

      <p class="sr-only" role="status">
        {cue?.kind === "file" && t.send.fileChosen(cue.name, formatBytes(cue.size, lang))}
        {cue?.kind === "files" && t.send.filesChosen(cue.count, formatBytes(cue.size, lang))}
        {added &&
          (channelLinks.has(added.linkId)
            ? `${added.name}: ${t.send.chat.unposted}`
            : t.send.status.waiting(added.name))}
        {cue?.kind === "cleared" && t.send.cleared}
      </p>
      <p class="sr-only" role="status">
        {/* Without the links that may have arrived (countText): each card says that aloud at the same moment. */}
        {(unfinished || allDone) && barText(t.send.sendingBar(delivered, sender.recipients.length))}
      </p>
      <p class="sr-only" role="status">
        {post && !forChat && t.send.chat.closed}
      </p>
      <BarShell
        done={allDone}
        // The fill comes with the first link: the page is prerendered without links, and the CSP
        // blocks the style attribute that sets the fill's width.
        progress={hasRecipients ? progress : undefined}
        traces={[{ log: traces }]}
        facts={about && !text ? fileFacts(t, about, sentFiles.length === going.length, hash) : []}
        visible={shown}
      >
        <SendBarRow
          status={status}
          stepText={stepText}
          sendingText={countText(t, sender.recipients)}
          notifyMe={notifyMe}
          onNewSend={onNewSend}
        />
      </BarShell>
    </Page>
  );
}
