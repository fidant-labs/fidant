// The menu's screen: the terminal's alternate screen with the cursor hidden,
// and raw keys. An uncaught error ends the process without the menu's own
// cleanup, so restoring is also hooked to `uncaughtExceptionMonitor`, which
// Node runs before it prints the error and exits: the shell gets its normal
// screen, cursor and line editing back, and the error lands in the scrollback.

type Input = { setRawMode(raw: boolean): unknown };
type Output = { write(text: string): unknown };

/** Enters the menu's screen. Returns the function that leaves it, which acts once. */
export function enterScreen(stdin: Input, stdout: Output): () => void {
  stdout.write("\x1b[?1049h\x1b[?25l");
  stdin.setRawMode(true);
  let restored = false;
  const restore = () => {
    if (restored) {
      return;
    }
    restored = true;
    process.off("uncaughtExceptionMonitor", restore);
    stdin.setRawMode(false);
    stdout.write("\x1b[?25h\x1b[?1049l");
  };
  process.on("uncaughtExceptionMonitor", restore);
  return restore;
}
