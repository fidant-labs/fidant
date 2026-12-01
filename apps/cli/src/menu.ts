// The interactive menu (FID-522): runs in the terminal's alternate screen, so
// nothing it shows, a link included, stays in the scrollback after it quits.
// Keys go through menu-state.ts, drawing through menu-view.ts, and the sending
// through sender.ts.

import { spawn } from "node:child_process";
import { basename } from "node:path";
import { findRecipient, isActive, type SenderState } from "@fidant/transfer/sender-state";
import {
  initialMenu,
  type MenuCommand,
  type MenuState,
  parseKeys,
  press,
  startFailed,
} from "./menu-state.ts";
import { ansi, plain, recipientStatus, render } from "./menu-view.ts";
import { printable } from "./printable.ts";
import { allDelivered, createSender, type Sender } from "./sender.ts";
import { enterScreen } from "./terminal.ts";

export type MenuOptions = {
  path: string;
  /** The file's size, from the stat that main.ts made. */
  size: number;
  origin: string;
  relay?: boolean;
  /** Recipients to start with, from --to. */
  names?: readonly string[];
};

/** Copies text to the system clipboard. Resolves false when no clipboard tool works. */
function copyToClipboard(text: string): Promise<boolean> {
  const tools: [string, string[]][] =
    process.platform === "darwin"
      ? [["pbcopy", []]]
      : process.platform === "win32"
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
      const child = spawn(tool[0], tool[1], { stdio: ["pipe", "ignore", "ignore"] });
      child.on("error", () => resolve(attempt(index + 1)));
      child.on("close", (code) => resolve(code === 0 ? true : attempt(index + 1)));
      child.stdin.end(text);
    });
  };
  return attempt(0);
}

/** Runs the menu until the person quits. Returns the exit code. */
export async function runMenu(options: MenuOptions): Promise<number> {
  const { stdin, stdout } = process;
  const file = { name: basename(options.path), size: options.size };
  const style = stdout.hasColors?.() ? ansi : plain;

  let menu: MenuState = initialMenu(options.names ?? [], options.relay ?? false);
  let sender: Sender | undefined;
  let senderState: SenderState | undefined;
  const messages: string[] = [];
  const speeds = new Map<string, number>();
  const samples = new Map<string, { at: number; bytes: number }>();
  let finish: (code: number) => void = () => {};
  const finished = new Promise<number>((resolve) => {
    finish = resolve;
  });

  let drawn = false;
  let pending: ReturnType<typeof setTimeout> | undefined;
  const draw = () => {
    pending = undefined;
    const lines = render({
      menu,
      file,
      style,
      speeds,
      messages,
      ...(senderState ? { sender: senderState } : {}),
    });
    // Home, then each line cleared to its end, then everything below.
    stdout.write(`\x1b[H${lines.map((line) => `${line}\x1b[K`).join("\r\n")}\x1b[J`);
    drawn = true;
  };
  const redraw = (now = false) => {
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

  const run = async (command: MenuCommand) => {
    switch (command.type) {
      case "start": {
        try {
          sender = await createSender({
            path: options.path,
            origin: options.origin,
            relay: command.relay,
            log,
            onChange(state) {
              senderState = state;
              if (allDelivered(state)) {
                menu = {
                  ...menu,
                  notice: "Every recipient has the file. a adds another, q quits.",
                };
              }
              redraw();
            },
          });
        } catch (error) {
          // For example the file went away since main.ts checked it: back to setup to try again.
          menu = startFailed(command, (error as Error).message);
          redraw(true);
          break;
        }
        for (const name of command.names) {
          sender.add(name);
        }
        senderState = sender.state();
        menu = {
          ...menu,
          notice: "Select a recipient and press c to copy their link, or s to show it.",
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
        senderState = sender?.state();
        redraw(true);
        break;
      case "copy":
        await copy(command.linkId);
        redraw(true);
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
        ? `Copied ${recipient.name}'s link. It holds the key to the file: send it only to them.`
        : "No clipboard tool found. Press s to show the link instead.",
    };
  }

  let queue = Promise.resolve();
  const onData = (data: Buffer) => {
    for (const key of parseKeys(data.toString("utf8"))) {
      const view = senderState
        ? {
            linkIds: senderState.recipients.map((r) => r.linkId),
            names: senderState.recipients.map((r) => r.name),
            active: senderState.recipients.filter(isActive).map((r) => r.linkId),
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

  const leaveScreen = enterScreen(stdin, stdout);
  stdin.resume();
  stdin.on("data", onData);
  const onResize = () => redraw(true);
  stdout.on("resize", onResize);
  redraw(true);

  try {
    return await finished;
  } finally {
    clearInterval(sampler);
    clearTimeout(pending);
    stdin.off("data", onData);
    stdout.off("resize", onResize);
    leaveScreen();
    stdin.pause();
    sender?.close();
    // A summary that stays in the scrollback: names and outcomes, never links.
    for (const recipient of senderState?.recipients ?? []) {
      stdout.write(
        `${printable(recipient.name)}: ${recipientStatus(recipient, file.size, undefined, plain, menu.relay)}\n`,
      );
    }
  }
}
