// The macOS share menu for a recipient's link (FID-538): a JXA script run by osascript opens
// the system's share menu (NSSharingServicePicker) at the pointer with the link, and the sender
// picks where it goes. The link reaches the script on its stdin, never in its arguments, since
// `ps` shows any process's arguments. Other platforms offer no share menu.

import { spawn } from "node:child_process";

/**
 * Reads one https link from stdin, prints `open` once the share menu shows, and exits 0 when the
 * sender picks nothing, shares or cancels the service's sheet, 1 when the service fails, and 2,
 * before any window, when stdin isn't one https link. It exits 0 after 10 minutes, and as soon
 * as its parent is gone. The picker needs an NSArray: a JS array gives it an empty menu.
 */
export const SHARE_SCRIPT = String.raw`ObjC.import("AppKit");
ObjC.import("stdlib");
ObjC.import("unistd");
const input = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const text = $.NSString.alloc.initWithDataEncoding(input, $.NSUTF8StringEncoding);
const link = text.isNil() ? "" : text.js;
if (!/^https:\/\/\S+$/.test(link)) $.exit(2);
const url = $.NSURL.URLWithString(link);
if (url.isNil()) $.exit(2);
const out = $.NSFileHandle.fileHandleWithStandardOutput;
const app = $.NSApplication.sharedApplication;
app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
const p = $.NSEvent.mouseLocation;
ObjC.registerSubclass({
  name: "FidantShareWindow",
  superclass: "NSWindow",
  methods: { canBecomeKeyWindow: { types: ["bool", []], implementation: () => true } },
});
const win = $.FidantShareWindow.alloc.initWithContentRectStyleMaskBackingDefer(
  $.NSMakeRect(p.x, p.y - 1, 1, 1),
  $.NSWindowStyleMaskBorderless,
  $.NSBackingStoreBuffered,
  false,
);
win.opaque = false;
win.backgroundColor = $.NSColor.clearColor;
win.level = $.NSFloatingWindowLevel;
ObjC.registerSubclass({
  name: "FidantShareDelegate",
  protocols: ["NSSharingServicePickerDelegate", "NSSharingServiceDelegate"],
  methods: {
    "sharingServicePicker:didChooseSharingService:": {
      types: ["void", ["id", "id"]],
      implementation: (_picker, service) => {
        if (service.isNil()) $.exit(0);
      },
    },
    "sharingServicePicker:delegateForSharingService:": {
      types: ["id", ["id", "id"]],
      implementation: function () {
        return this;
      },
    },
    "sharingService:didShareItems:": {
      types: ["void", ["id", "id"]],
      implementation: () => $.exit(0),
    },
    "sharingService:didFailToShareItems:error:": {
      types: ["void", ["id", "id", "id"]],
      implementation: (_service, _items, error) =>
        $.exit(error.code === $.NSUserCancelledError ? 0 : 1),
    },
    "sharingService:sourceWindowForShareItems:sharingContentScope:": {
      types: ["id", ["id", "id", "void *"]],
      implementation: () => win,
    },
  },
});
const picker = $.NSSharingServicePicker.alloc.initWithItems($.NSArray.arrayWithObject(url));
// NSSharingServicePicker.delegate is weak: hold the delegate for the script's life, or it is
// collected and none of its exits fire, leaving only the timers below.
const delegate = $.FidantShareDelegate.alloc.init;
picker.delegate = delegate;
ObjC.registerSubclass({
  name: "FidantShareTimers",
  methods: {
    "start:": {
      types: ["void", ["id"]],
      implementation: () => {
        app.activateIgnoringOtherApps(true);
        win.makeKeyAndOrderFront(null);
        picker.showRelativeToRectOfViewPreferredEdge(
          win.contentView.bounds,
          win.contentView,
          $.NSMinYEdge,
        );
        out.writeData($("open\n").dataUsingEncoding($.NSUTF8StringEncoding));
      },
    },
    "orphan:": {
      types: ["void", ["id"]],
      implementation: () => {
        if ($.getppid() === 1) $.exit(0);
      },
    },
    "cap:": {
      types: ["void", ["id"]],
      implementation: () => $.exit(0),
    },
  },
});
const timers = $.FidantShareTimers.alloc.init;
$.NSTimer.scheduledTimerWithTimeIntervalTargetSelectorUserInfoRepeats(0.2, timers, "start:", null, false);
// In the common modes, so they fire while the share menu tracks events too.
const loop = $.NSRunLoop.currentRunLoop;
loop.addTimerForMode(
  $.NSTimer.timerWithTimeIntervalTargetSelectorUserInfoRepeats(1, timers, "orphan:", null, true),
  $.NSRunLoopCommonModes,
);
loop.addTimerForMode(
  $.NSTimer.timerWithTimeIntervalTargetSelectorUserInfoRepeats(600, timers, "cap:", null, false),
  $.NSRunLoopCommonModes,
);
app.run;
`;

/** Whether this platform has a share menu the command can open. */
export function shareOffered(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "darwin";
}

export type ShareMenu = {
  /** Whether the menu showed. */
  opened: boolean;
  /** The helper's exit code once it ends: 1 when the service the sender picked failed. */
  done: Promise<number | null>;
  /** Closes the menu, if it is still open. */
  close(): void;
};

/**
 * Opens the macOS share menu with `url`, which goes to the helper on its stdin. Settles once,
 * when the helper says the menu is open, or with `opened: false` when osascript can't start,
 * the helper ends first, or it says nothing within `readyMs`, in which case it is killed. As in
 * copyToClipboard, EPIPE on the stdin of a helper that never started is ignored.
 */
export function openShareMenu(
  url: string,
  run: typeof spawn = spawn,
  readyMs = 10_000,
): Promise<ShareMenu> {
  return new Promise((resolve) => {
    const child = run("osascript", ["-l", "JavaScript", "-e", SHARE_SCRIPT], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const close = () => {
      child.kill("SIGTERM");
    };
    const done = new Promise<number | null>((resolveDone) => {
      child.on("error", () => resolveDone(null));
      child.on("close", (code: number | null) => resolveDone(code));
    });
    let settled = false;
    const settle = (opened: boolean) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ opened, done, close });
      }
    };
    const timer = setTimeout(() => {
      close();
      settle(false);
    }, readyMs);
    let said = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      said += chunk;
      if (said.split("\n").slice(0, -1).includes("open")) {
        settle(true);
      }
    });
    child.on("error", () => settle(false));
    child.on("close", () => settle(false));
    child.stdin?.on("error", () => {});
    child.stdin?.end(url);
  });
}
