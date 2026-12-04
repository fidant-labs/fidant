// The macOS share menu for a recipient's link (FID-538): a JXA script run by osascript opens
// the system's share menu (NSSharingServicePicker) at the pointer with the link, and the sender
// picks where it goes. The link reaches the script on its stdin, never in its arguments, since
// `ps` shows any process's arguments. Other platforms offer no share menu.

import { spawn } from "node:child_process";

/**
 * The title the share menu's card shows for the link: the receive page's link-preview title
 * (`receiveTitle` in apps/web/src/i18n/site-en.ts).
 */
export const SHARE_TITLE = "Sent to you with Fidant";

/** The card's icon: apps/web/public/apple-touch-icon.png, the page's own icon, in base64. */
export const SHARE_ICON_PNG_BASE64 =
  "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";

/**
 * Reads one https link from stdin, prints `open` once the share menu shows, and exits 0 when the
 * sender picks nothing, shares or cancels the service's sheet, 1 when the service fails, and 2,
 * before any window, when stdin isn't one https link. It exits 0 after 10 minutes, and as soon
 * as its parent is gone. The picker needs an NSArray: a JS array gives it an empty menu. The link
 * goes in an NSPreviewRepresentingActivityItem with SHARE_TITLE and SHARE_ICON_PNG_BASE64, so
 * the menu draws its card from them and fetches nothing: given the bare NSURL, macOS fetched the
 * link's page (without its fragment) to draw the card as soon as the menu opened (0081). The two
 * constants go in as JSON string literals; neither holds a backslash or a backtick.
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
// Node 26 needs macOS 13.5 or later, so NSPreviewRepresentingActivityItem (macOS 13) is always
// there. Its item is the same NSURL, fragment included, which the picked service gets.
const icon = $.NSImage.alloc.initWithData(
  $.NSData.alloc.initWithBase64EncodedStringOptions($(${JSON.stringify(SHARE_ICON_PNG_BASE64)}), 0),
);
const item = $.NSPreviewRepresentingActivityItem.alloc.initWithItemTitleImageIcon(
  url,
  $(${JSON.stringify(SHARE_TITLE)}),
  $(),
  icon,
);
const picker = $.NSSharingServicePicker.alloc.initWithItems($.NSArray.arrayWithObject(item));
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
};

export type ShareStart = {
  /** Settles once the helper says the menu is open, or has failed or been killed. */
  ready: Promise<ShareMenu>;
  /** Kills the helper now, whether it is still starting or the menu is open. */
  close(): void;
};

/**
 * Starts the macOS share menu with `url`, which goes to the helper on its stdin. The handle
 * comes back at once, so a caller that quits before the helper settles can still kill it.
 * `ready` settles once, when the helper says the menu is open, or with `opened: false` when
 * osascript can't start, the helper ends first, or it says nothing within `readyMs`, in which
 * case it is killed. As in copyToClipboard, EPIPE on the stdin of a helper that never started
 * is ignored.
 */
export function openShareMenu(
  url: string,
  run: typeof spawn = spawn,
  readyMs = 10_000,
): ShareStart {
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
  const ready = new Promise<ShareMenu>((resolve) => {
    let settled = false;
    const settle = (opened: boolean) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ opened, done });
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
  return { ready, close };
}
