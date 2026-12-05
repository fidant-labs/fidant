// The terminal side of `fidant --browser`: hands one file to Fidant's send page in the
// sender's own browser (handoff.ts, decisions 0040, 0042, 0052 and 0085), runs while the page
// holds it and turns how the handoff ended into an exit code (decision 0057). Ctrl-C ends the
// process, and with it the server and the page's hold, with 130. When the file had started to go
// out, which is when the hold opened, and the handoff then ended as dropped or refused, the line
// also warns that someone else on this computer may have taken part of it (decisions 0078 and
// 0085).

import { execFile } from "node:child_process";
import { open as openFile } from "node:fs/promises";
import { basename } from "node:path";
import { handoffUrl } from "@fidant/protocol";
import { EXIT } from "./exit-codes.ts";
import { fileRefusal } from "./file-problem.ts";
import { startHandoff } from "./handoff.ts";
import { errorReason, printable } from "./printable.ts";

/** Opens the address in the default browser, or says to open it by hand. */
function openBrowser(url: string, err: (line: string) => void = console.error) {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
        : ["xdg-open", [url]];
  execFile(command, args, (error) => {
    if (error) {
      err(`Could not open a browser. Open this address yourself:\n  ${url}`);
    }
  });
}

export async function runBrowser(options: {
  /** The file's absolute path. */
  path: string;
  /** The Fidant origin whose send page takes the file, like https://fidant.se. */
  origin: string;
  /** How long to wait for a page to take the file (open the hold), validated by waitMilliseconds. */
  waitMs: number;
  /** Open the address in the browser; false prints it instead (--no-open). */
  open: boolean;
  start?: typeof startHandoff;
  openUrl?: (url: string) => void;
  /** Where the address and the outcome go (stdout). */
  out?: (line: string) => void;
  /** Where errors go (stderr). */
  err?: (line: string) => void;
}): Promise<number> {
  const {
    path,
    origin,
    waitMs,
    start = startHandoff,
    out = console.log,
    err = console.error,
    openUrl = (url: string) => openBrowser(url, err),
  } = options;
  const fail = (message: string, code: number = EXIT.error) => {
    err(`fidant: ${message}`);
    return code;
  };

  // Opened once: the handoff serves exactly what it measures now, from this open file.
  let file: Awaited<ReturnType<typeof openFile>>;
  try {
    file = await openFile(path);
  } catch (error) {
    return fail(`cannot read ${printable(path)}: ${errorReason(error)}`);
  }
  let measured: Awaited<ReturnType<typeof file.stat>>;
  try {
    measured = await file.stat();
  } catch (error) {
    await file.close().catch(() => {});
    return fail(`cannot read ${printable(path)}: ${errorReason(error)}`);
  }
  if (!measured.isFile()) {
    await file.close();
    return fail(`${printable(path)} is not a file`);
  }
  // The page refuses a handed file whose name it can't send, and a handed file has no type.
  // Refused here, before anything listens, so the command never says it handed it, in the
  // page's words, as `fidant <file>` refuses it (file-problem.ts). The name isn't printed:
  // printable() leaves line and paragraph separators and runs of spaces, which the page refuses.
  const refusal = fileRefusal({ name: basename(path), type: "", size: measured.size });
  if (refusal) {
    await file.close();
    return fail(refusal);
  }
  let handoff: Awaited<ReturnType<typeof startHandoff>>;
  try {
    handoff = await start({
      file,
      name: basename(path),
      size: measured.size,
      mtimeMs: measured.mtimeMs,
      origin,
    });
  } catch (error) {
    // Said in one line, like EADDRINUSE, without a stack trace.
    await file.close().catch(() => {});
    return fail(
      `could not listen on 127.0.0.1: ${errorReason(error)}; stopped. Run the command again.`,
    );
  }
  const url = handoffUrl(origin, handoff.port, handoff.token);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), waitMs);
  });
  // The command can't tell whose page took the file (decision 0042), so it doesn't say "your browser".
  const handedLine =
    "Handed the file to the page that asked for it. If your browser doesn't show it, someone else on this computer may have taken it.";
  let saidHanded = false;
  const sayHanded = () => {
    if (!saidHanded) {
      saidHanded = true;
      out(handedLine);
    }
  };
  // The page opening the hold is when it took the file: --wait stops counting and the command says
  // so at once, then runs until the page lets go of the file or another end (decision 0085).
  void handoff.taken.then(() => {
    clearTimeout(timer);
    sayHanded();
  });

  if (options.open) {
    out(`Opening ${origin} in your browser with ${printable(basename(path))}…`);
    openUrl(url);
  } else {
    out(`Open this address in your browser:\n  ${url}`);
  }

  const end = await Promise.race([handoff.done, late]);
  clearTimeout(timer);
  await handoff.close();
  // Whoever opened the hold got the file's name and size, and perhaps some of its ranges, so the
  // dropped, refused, changed and failed lines say so (decisions 0078, 0085 and 0095). The first sentence of each stays as
  // it was without it. --wait stops counting when the hold opens, so the late line never follows
  // a started file: whoever opened the hold gets the handed line, which warns already.
  const started = handoff.fileStarted;
  // Said after the first sentence of the refused, changed and failed lines once the file started
  // to go out (decisions 0078 and 0095).
  const takenPart = started
    ? " The file had started to go out, so someone else on this computer may have taken part of it."
    : "";
  switch (end) {
    case "late":
      // --wait ran out with no page taking the file: the timeout code (decision 0057).
      return fail(
        "no browser took the file in time; stopped. Run the command again, or, in Safari, which can't take it, run fidant without --browser to send it from here.",
        EXIT.timeout,
      );
    case "refused":
      return fail(
        `too many wrong or missing tokens; stopped.${takenPart} Run the command again for a new address.`,
      );
    case "changed":
      return fail(
        `the file changed while it was being handed over; stopped.${takenPart} Run the command again once it has stopped changing.`,
      );
    case "failed":
      return fail(
        handoff.failure?.during === "server"
          ? `the handoff's server on 127.0.0.1 failed: ${handoff.failure.reason}; stopped.${takenPart} Run the command again.`
          : `could not read ${printable(path)} while handing it over: ${handoff.failure?.reason ?? "unknown error"}; stopped.${takenPart} Run the command again.`,
      );
    case "dropped":
      // The page drops the handoff when the person picks a file, adds a link or starts a new send,
      // so the line names none of them (decision 0052). The person may have picked another file
      // while it was on its way, so the warning allows for that (decision 0078).
      return fail(
        started
          ? "the send page moved on without the file; stopped. The file had started to go out, so if you didn't choose something else on the page, someone else on this computer may have taken part of it."
          : "the send page moved on without the file; stopped.",
      );
    case "reused":
      return fail(
        "the address was used twice, so someone else may have read it and taken the file; stopped.",
      );
    case "handed":
      // The hold closed: the page that took the file let go of it (decision 0085). The handed line
      // came when the hold opened; said here only should that not have been seen yet.
      sayHanded();
      out("The send page let go of the file; stopped.");
      return EXIT.delivered;
  }
}
