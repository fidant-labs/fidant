// The interactive menu (FID-522): runs in the terminal's alternate screen, so
// nothing it shows, a link included, stays in the scrollback after it quits.
// Keys go through menu-state.ts, drawing through menu-view.ts, and the sending
// through sender.ts. It sends files, secret texts or both, and never shows a text or its length.
// With the relay refused, a link that can't connect directly asks the sender to allow our relay
// for it (decision 0036): the menu rings the terminal's bell once and says so, and r answers.
// On macOS, s opens the system's share menu with the selected recipient's link (FID-538,
// share-menu.ts); one at a time, and one still open when the menu ends is closed.
// With `check`, every link has the safety number on: when a recipient's channel opens the menu
// rings once, shows the number on their row only and y or n answers it. The number is never
// logged and never in the summary that stays after the menu.

import { spawn } from "node:child_process";
import { basename } from "node:path";
import { findRecipient, isActive, type SenderState } from "@fidant/transfer/sender-state";
import { TEXT_NAME, TEXT_TYPE } from "@fidant/transfer/text-secret";
import { ARM_MS } from "./check-prompt.ts";
import { fileType } from "./file-type.ts";
import { installKind, upgradeHow } from "./install.ts";
import { initialMenu, type MenuCommand, type MenuState, parseKeys, press } from "./menu-state.ts";
import { ansi, noteLines, plain, recipientStatus, render, type What } from "./menu-view.ts";
import { errorReason, printable } from "./printable.ts";
import { rawTerminal } from "./raw-terminal.ts";
import {
  allDelivered,
  createSender,
  type Sender,
  type SenderInput,
  type SenderSeams,
} from "./sender.ts";
import { openShareMenu, type ShareStart, shareOffered } from "./share-menu.ts";
import type { SignalingServer } from "./signaling.ts";

/**
 * The files at `path` with their sizes, from the stat that main.ts made, in order, then the
 * secret `texts` (checked by secretProblem).
 */
export type MenuInput = {
  files?: readonly { path: string; size: number }[];
  texts?: readonly string[];
};

export type MenuOptions = MenuInput & {
  origin: string;
  /** The signaling server to host the links on. */
  signalingUrl: string;
  relayUrls: SignalingServer["relayUrls"];
  relay?: boolean;
  /** Recipients to start with, from --to. */
  names?: readonly string[];
  /** The sender's own name to start with, from --from, already checked. */
  from?: string;
  /** Whether every link has the safety number on, confirmed on its row (y or n). */
  check?: boolean;
  /** For apps/e2e: the seams the test hooks set (test-hooks.ts). */
  sender?: SenderSeams;
};

/**
 * Copies `text` with the first clipboard tool that works. Each tool's attempt settles once: a
 * missing tool can emit both `error` and `close`, which would otherwise run the next tool
 * twice. Writing to a tool that never started fails with EPIPE on its stdin, which is ignored
 * so it can't crash the menu in the alternate screen.
 */
export function copyToClipboard(
  text: string,
  platform: NodeJS.Platform = process.platform,
  run: typeof spawn = spawn,
): Promise<boolean> {
  const tools: [string, string[]][] =
    platform === "darwin"
      ? [["pbcopy", []]]
      : platform === "win32"
        ? [["clip", []]]
        : [
            ["wl-copy", []],
            ["xclip", ["-selection", "clipboard"]],
            ["xsel", ["--clipboard", "--input"]],
          ];
  const attempt = (index: number): Promise<boolean> => {
    const tool = tools[index];
    if (!tool) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      let done = false;
      const settle = (ok: boolean) => {
        if (!done) {
          done = true;
          resolve(ok ? true : attempt(index + 1));
        }
      };
      const child = run(tool[0], tool[1], { stdio: ["pipe", "ignore", "ignore"] });
      child.on("error", () => settle(false));
      child.on("close", (code) => settle(code === 0));
      child.stdin?.on("error", () => {});
      child.stdin?.end(text);
    });
  };
  return attempt(0);
}

/** The terminal, the process and the sender the menu uses; tests pass their own. */
export type MenuIo = {
  stdin: Pick<NodeJS.ReadStream, "on" | "off" | "setRawMode" | "resume" | "pause">;
  stdout: Pick<NodeJS.WriteStream, "write" | "on" | "off" | "hasColors">;
  stderr: Pick<NodeJS.WriteStream, "write">;
  /** Where the signal and crash handlers go. */
  events: Pick<NodeJS.Process, "on" | "once" | "off">;
  exit(code: number): void;
  createSender: typeof createSender;
  /** Whether s opens the share menu; shareOffered() by default. */
  share: boolean;
  /** Opens the share menu with a link; openShareMenu by default. */
  openShare(url: string): ShareStart;
};

/** Exit codes after a signal, as a shell reports them: 128 and the signal's number. */
const SIGNAL_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 } as const;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Runs the menu until the person quits. Returns the exit code. */
export async function runMenu(options: MenuOptions, io: Partial<MenuIo> = {}): Promise<number> {
  const {
    stdin = process.stdin,
    stdout = process.stdout,
    stderr = process.stderr,
    events = process,
    exit = (code: number) => process.exit(code),
  } = io;
  const makeSender = io.createSender ?? createSender;
  const share = io.share ?? shareOffered();
  const openShare = io.openShare ?? ((url: string) => openShareMenu(url));
  const files = (options.files ?? []).map((f) => ({ name: basename(f.path), size: f.size }));
  const texts = options.texts ?? [];
  const input: SenderInput = {
    paths: (options.files ?? []).map((f) => f.path),
    texts,
  };
  // Each item's META, which the sender's name is checked beside, as sender.ts sends it; a
  // secret's name and size are never shown.
  const metas = files.map((f) => ({ ...f, type: fileType(f.name) }));
  for (const text of texts) {
    metas.push({ name: TEXT_NAME, size: Buffer.byteLength(text, "utf8"), type: TEXT_TYPE });
  }
  const what: What = metas.length > 1 ? "transfer" : texts.length > 0 ? "secret" : "file";
  // The bar's total: the items' sizes, without the bundle's header, which it caps at.
  const file = {
    name: metas.length === 1 ? (metas[0]?.name ?? "") : "",
    size: metas.reduce((total, meta) => total + meta.size, 0),
    secrets: texts.length,
    ...(metas.length > 1 && { files }),
  };
  const style = stdout.hasColors?.() ? ansi : plain;
  const upgrade = upgradeHow(installKind());

  let menu: MenuState = initialMenu(options.names ?? [], options.relay ?? false, {
    ...(options.from && { from: options.from }),
    files: metas,
  });
  let sender: Sender | undefined;
  let senderState: SenderState | undefined;
  const messages: string[] = [];
  const speeds = new Map<string, number>();
  const samples = new Map<string, { at: number; bytes: number }>();
  /** The attempt each link last asked with, so a new ask rings once and a redraw never does. */
  const asked = new Map<string, string>();
  /** Each link's safety number while its row is checking, and whether the sender said y. */
  const numbers = new Map<string, { number: string; said: boolean; at: number }>();
  /** The notices that asked for y, n or r, the latest last, and whether each one's link still takes that key. */
  let questions: { notice: string; stands: () => boolean }[] = [];
  const askFor = (notice: string, stands: () => boolean) => {
    questions.push({ notice, stands });
    menu = { ...menu, notice };
  };
  /** Why the menu ended early, written to stderr once the terminal is restored. */
  let failure: string | undefined;
  let finish: (code: number) => void = () => {};
  const finished = new Promise<number>((resolve) => {
    finish = resolve;
  });

  let restored = false;
  let drawn = false;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const draw = () => {
    pending = undefined;
    // After restore() the main screen is the user's: a late change must not paint the menu, and
    // its links, into the scrollback. The exit summary and error message are written elsewhere.
    if (restored) {
      return;
    }
    const lines = render({
      menu,
      file,
      style,
      upgrade,
      speeds,
      messages,
      share,
      check: options.check ?? false,
      checks: numbers,
      ...(senderState ? { sender: senderState } : {}),
    });
    // Home, then each line cleared to its end, then everything below.
    stdout.write(`\x1b[H${lines.map((line) => `${line}\x1b[K`).join("\r\n")}\x1b[J`);
    drawn = true;
  };
  const redraw = (now = false) => {
    if (restored) {
      return;
    }
    if (now || !drawn) {
      clearTimeout(pending);
      draw();
    } else {
      pending ??= setTimeout(draw, 100);
    }
  };
  const log = (line: string) => {
    messages.push(line);
    messages.splice(0, messages.length - 3);
    redraw();
  };

  const sampler = setInterval(() => {
    const now = Date.now();
    for (const recipient of senderState?.recipients ?? []) {
      const last = samples.get(recipient.linkId);
      if (last && recipient.status === "receiving") {
        const seconds = (now - last.at) / 1000;
        speeds.set(recipient.linkId, Math.max(0, (recipient.bytesSent - last.bytes) / seconds));
      } else {
        speeds.delete(recipient.linkId);
      }
      samples.set(recipient.linkId, { at: now, bytes: recipient.bytesSent });
    }
    redraw();
  }, 1000);

  const startSender = (relay: boolean, from: string) =>
    makeSender({
      ...options.sender,
      ...input,
      origin: options.origin,
      signalingUrl: options.signalingUrl,
      relayUrls: options.relayUrls,
      relay,
      // The menu answers the ask to allow our relay for one link (r).
      asks: true,
      check: options.check ?? false,
      from,
      log,
      onCheckNumber(linkId, number) {
        numbers.set(linkId, { number, said: false, at: Date.now() });
        const recipient = senderState && findRecipient(senderState, linkId);
        const before =
          recipient?.lastCheck === "differed"
            ? " The number was marked as different before. Someone may be in between, so check every digit."
            : "";
        askFor(
          `${recipient?.name ?? "A recipient"}'s safety number is on their row.${before} Compare it with the one they read aloud, then select their row and press y if it matches or n if it differs.`,
          () => numbers.get(linkId)?.number === number && !numbers.get(linkId)?.said,
        );
        if (!restored) {
          stdout.write("\x07");
        }
        // At once, so a y or n is never about a number the screen doesn't show yet.
        redraw(true);
      },
      onChange(state) {
        senderState = state;
        // A number lasts only while its row is checking: an ended attempt's never comes back.
        for (const linkId of numbers.keys()) {
          if (findRecipient(state, linkId)?.status !== "checking") {
            numbers.delete(linkId);
          }
        }
        noticeAsks(state);
        // A question that no longer stands gives its place to the latest one that does.
        const asking = questions.some((question) => question.notice === menu.notice);
        questions = questions.filter((question) => question.stands());
        if (asking) {
          const { notice: _, ...rest } = menu;
          const next = questions.at(-1);
          menu = next ? { ...rest, notice: next.notice } : rest;
        }
        if (allDelivered(state)) {
          menu = { ...menu, notice: `Every recipient has the ${what}. a adds another, q quits.` };
        }
        redraw();
      },
    });

  /** Rings once and says so when a link newly asks to allow our relay. */
  const noticeAsks = (state: SenderState) => {
    for (const recipient of state.recipients) {
      if (recipient.ask === undefined) {
        asked.delete(recipient.linkId);
      } else if (asked.get(recipient.linkId) !== recipient.ask) {
        asked.set(recipient.linkId, recipient.ask);
        askFor(
          `${recipient.name}'s link couldn't connect directly. Select it and press r to allow our relay.`,
          () =>
            !!senderState && findRecipient(senderState, recipient.linkId)?.ask === recipient.ask,
        );
        if (!restored) {
          stdout.write("\x07");
        }
      }
    }
  };

  const run = async (command: MenuCommand) => {
    switch (command.type) {
      case "start": {
        try {
          sender = await startSender(command.relay, command.from);
        } catch (error) {
          // No sender to show: quit rather than leave the menu sending nothing. A system error's
          // reason only, as without the menu: its message names the path, which could be a secret.
          failure = `Could not start sending: ${errorReason(error)}`;
          finish(1);
          break;
        }
        for (const name of command.names) {
          sender.add(name);
        }
        senderState = sender.state();
        menu = {
          ...menu,
          notice: share
            ? "Select a recipient and press c to copy their link, s to share it or v to view it."
            : "Select a recipient and press c to copy their link, or v to view it.",
        };
        redraw(true);
        break;
      }
      case "add": {
        const linkId = sender?.add(command.name);
        senderState = sender?.state();
        if (!linkId) {
          menu = { ...menu, notice: "No more links can be added." };
        } else {
          menu = { ...menu, cursor: (senderState?.recipients.length ?? 1) - 1 };
          const added = senderState && findRecipient(senderState, linkId);
          menu = {
            ...menu,
            notice: `Press c to copy ${added?.name ?? "the new recipient"}'s link.`,
          };
        }
        redraw(true);
        break;
      }
      case "remove":
        sender?.remove(command.linkId);
        if (sharing?.linkId === command.linkId) {
          closeShare();
        }
        senderState = sender?.state();
        redraw(true);
        break;
      case "confirm": {
        const shown = numbers.get(command.linkId);
        // A row whose number changed since the key keeps asking about the new one.
        if (shown?.number === command.number) {
          // After n the number goes at once; the row returns to waiting once the attempt ends.
          if (command.matches) {
            numbers.set(command.linkId, { ...shown, said: true });
          } else {
            numbers.delete(command.linkId);
          }
        }
        sender?.confirm(command.linkId, command.matches, command.number);
        senderState = sender?.state();
        redraw(true);
        break;
      }
      case "allow":
        sender?.allow(command.linkId);
        senderState = sender?.state();
        redraw(true);
        break;
      case "copy":
        await copy(command.linkId);
        redraw(true);
        break;
      case "share":
        // Not awaited: the helper can take seconds to start, and q or d must not wait for it.
        openShareFor(command.linkId);
        break;
      case "quit":
        finish(senderState && allDelivered(senderState) ? 0 : 1);
        break;
    }
  };

  async function copy(linkId: string): Promise<void> {
    const recipient = senderState && findRecipient(senderState, linkId);
    if (!recipient) {
      return;
    }
    menu = {
      ...menu,
      notice: (await copyToClipboard(recipient.url))
        ? `Copied ${recipient.name}'s link. It holds the key to the ${what}: send it only to them.`
        : "No clipboard tool found. Press v to view the link instead.",
    };
  }

  const SHARE_FAILED = "Couldn't open the share menu. Press c to copy the link or v to view it.";
  /**
   * The share menu, starting or open, if any, and whose link it holds. One at a time: a new s,
   * removing its recipient, the menu's end and restore close it, and closing kills the helper
   * at once, even before it has said the menu is open.
   */
  let sharing: { linkId: string; start: ShareStart } | undefined;
  const closeShare = () => {
    const current = sharing;
    sharing = undefined;
    current?.start.close();
  };

  /**
   * Starts the share menu with the recipient's link and returns at once, so the key queue never
   * waits for the helper to start. The notice changes once it shows or fails; a service that
   * fails later (exit 1) says so then.
   */
  function openShareFor(linkId: string): void {
    const recipient = senderState && findRecipient(senderState, linkId);
    // A share queued behind the menu's end would start a helper nothing closes.
    if (!recipient || restored) {
      return;
    }
    closeShare();
    const current = { linkId, start: openShare(recipient.url) };
    sharing = current;
    menu = { ...menu, notice: "Opening the share menu…" };
    redraw(true);
    current.start.ready.then(
      (opened) => {
        if (sharing !== current) {
          // Replaced, removed or closed while it started: it is already killed.
          return;
        }
        if (!opened.opened) {
          sharing = undefined;
          menu = { ...menu, notice: SHARE_FAILED };
          redraw(true);
          return;
        }
        menu = {
          ...menu,
          notice: `Pick where to send ${recipient.name}'s link. It holds the key to the ${what}: send it only to them.`,
        };
        redraw(true);
        void opened.done.then((code) => {
          if (sharing !== current) {
            return;
          }
          sharing = undefined;
          if (code === 1) {
            menu = { ...menu, notice: SHARE_FAILED };
            redraw(true);
          }
        });
      },
      () => {
        if (sharing === current) {
          sharing = undefined;
          menu = { ...menu, notice: SHARE_FAILED };
          redraw(true);
        }
      },
    );
  }

  let queue = Promise.resolve();
  const onText = (text: string) => {
    for (const key of parseKeys(text)) {
      const view = senderState
        ? {
            linkIds: senderState.recipients.map((r) => r.linkId),
            names: senderState.recipients.map((r) => r.name),
            active: senderState.recipients.filter(isActive).map((r) => r.linkId),
            asking: senderState.recipients.filter((r) => r.ask !== undefined).map((r) => r.linkId),
            checking: new Map(
              senderState.recipients.flatMap((r) => {
                const check = numbers.get(r.linkId);
                return r.status === "checking" &&
                  check?.said === false &&
                  Date.now() - check.at >= ARM_MS
                  ? [[r.linkId, check.number] as const]
                  : [];
              }),
            ),
            share,
          }
        : undefined;
      const next = press(menu, key, view);
      menu = next.state;
      for (const command of next.commands) {
        // In order, so a command never races the next key.
        queue = queue
          .then(() => run(command))
          .catch((error: unknown) => {
            log(`Something went wrong: ${(error as Error).message}`);
          });
      }
    }
    redraw(true);
  };

  const onResize = () => redraw(true);
  // A signal or a crash would otherwise leave the terminal in raw mode on the alternate screen.
  // In raw mode ctrl-c arrives as a key, but `kill -INT` still sends SIGINT.
  const onSignal = (signal: NodeJS.Signals) =>
    end(SIGNAL_CODES[signal as keyof typeof SIGNAL_CODES] ?? 1);
  let ending = false;
  /**
   * Restores the terminal, then exits with `code` once the sender's socket has closed, which
   * Sender.close caps at CLOSE_WAIT_MS, so the server sees a 1000 close rather than a 1006
   * (0033). Exits at once when no sender is running. Runs once. A signal while it waits ends
   * the process at once, since the signal handlers are gone.
   */
  const end = (code: number, error?: unknown) => {
    if (ending) {
      return;
    }
    ending = true;
    // The exit below decides the code: a quit or a failed start while the socket closes doesn't.
    finish = () => {};
    let closing: Promise<void> | undefined;
    // Whatever throws below, the exit is still scheduled and the crash handlers given back.
    try {
      try {
        unlistenSignals();
        terminal.restore();
      } finally {
        try {
          closing = sender?.close();
        } finally {
          if (error !== undefined) {
            stderr.write(`${printable(message(error))}\n`);
          }
        }
      }
    } finally {
      const leave = () => {
        terminal.release();
        exit(code);
      };
      if (closing) {
        closing.then(leave, leave);
      } else {
        leave();
      }
    }
  };
  const unlistenSignals = () => {
    for (const signal of Object.keys(SIGNAL_CODES)) {
      events.off(signal, onSignal);
    }
  };

  stdout.write("\x1b[?1049h\x1b[?25l");
  const terminal = rawTerminal({
    stdin,
    events,
    onText,
    // Leaves the alternate screen and gives the terminal back as it was.
    onRestore: () => {
      restored = true;
      closeShare();
      clearInterval(sampler);
      clearTimeout(pending);
      stdout.off("resize", onResize);
      stdout.write("\x1b[?25h\x1b[?1049l");
    },
    // The crash handlers stay installed while the close is awaited, after a signal, a crash or a
    // quit, so a late error, such as one from the peer's teardown, is ignored there instead of
    // reaching Node's default handler, which would print it raw and exit with its own code.
    // end() ignores it.
    onCrash: (error) => end(1, error),
  });
  for (const signal of Object.keys(SIGNAL_CODES)) {
    events.once(signal, onSignal);
  }
  stdout.on("resize", onResize);
  redraw(true);

  try {
    return await finished;
  } finally {
    // A late error while the socket closes is ignored (onCrash), and the code stays the quit's.
    ending = true;
    // Opened at once, so a synchronous throw below still gives the crash handlers back.
    try {
      terminal.restore();
      unlistenSignals();
      if (failure) {
        stderr.write(`${printable(failure)}\n`);
      }
      // Starts the close before the summary and waits for it after, so the caller exits only once
      // the socket's 1000 close frame is out, or Sender.close's cap has passed.
      const closing = sender?.close();
      // A summary that stays in the scrollback: names and outcomes, never links.
      for (const recipient of senderState?.recipients ?? []) {
        stdout.write(
          `${printable(recipient.name)}: ${recipientStatus(recipient, file.size, undefined, plain, menu.relay, what, upgrade, file.secrets > 0)}\n${noteLines(
            // The close above cuts off a try that waits only for its receipt.
            recipient.endSent ? { ...recipient, unconfirmed: true } : recipient,
            plain,
          )
            .map((line) => `  ${line}\n`)
            .join("")}`,
        );
      }
      await closing;
    } finally {
      terminal.release();
    }
  }
}
