import { stripVTControlCharacters } from "node:util";
import type { ObservationRecord } from "../observations.ts";
import type { Capture, Finding } from "./scan.ts";

/**
 * The captures in one actor's observation records. `file` names the JSONL file, such as
 * `observations/<test>/<actor>.jsonl`; each point adds the record's 1-based line and field, such as
 * `…/sender.jsonl#12 request.headers.referer`. Bodies and binary frames are stored as base64, so
 * they are decoded here and scanned as the bytes that went over the wire.
 */
export function recordCaptures(file: string, records: readonly ObservationRecord[]): Capture[] {
  const captures: Capture[] = [];
  records.forEach((record, index) => {
    const at = `${file}#${index + 1} ${record.type}`;
    const add = (field: string, bytes: Buffer, contentEncoding?: string) =>
      captures.push({
        point: `${at}.${field}`,
        bytes,
        ...(contentEncoding ? { hints: { contentEncoding } } : {}),
      });
    add("url", Buffer.from(record.url));
    switch (record.type) {
      case "request":
      case "response":
        // A local response hands the sender's own browser its file (decision 0040).
        if (record.type === "response" && record.local) {
          break;
        }
        // The name is part of the capture: a header name could carry a secret too.
        for (const [name, value] of Object.entries(record.headers)) {
          add(`headers.${name}`, Buffer.from(`${name}: ${value}`));
        }
        if (record.type === "request" && record.body !== undefined) {
          add("body", Buffer.from(record.body, "base64"), record.headers["content-encoding"]);
        }
        break;
      case "frame-sent":
      case "frame-received":
      case "control-sent":
      case "control-received":
        add("payload", Buffer.from(record.payload, record.base64 ? "base64" : "utf8"));
        break;
      case "requestfailed":
        add("failure", Buffer.from(record.failure));
        break;
      case "console":
        add("text", Buffer.from(record.text));
        break;
    }
  });
  return captures;
}

/**
 * One `limit` finding per request record whose body Playwright did not expose, so the scan could
 * not see it. Like decode truncation, it fails a check instead of passing silently. Points match
 * `recordCaptures`, so a finding names the record's line.
 */
export function bodyLimits(file: string, records: readonly ObservationRecord[]): Finding[] {
  const findings: Finding[] = [];
  records.forEach((record, index) => {
    if (record.type !== "request" || !record.bodyMissing) {
      return;
    }
    findings.push({
      class: "limit",
      label: "request body not visible",
      point: `${file}#${index + 1} ${record.type}.body`,
      view: "raw",
      offset: 0,
      length: 0,
      context: "",
    });
  });
  return findings;
}

/** A slice of a log file: its whole lines from `start`, and the line number of the first one. */
export interface LogSlice {
  lines: string[];
  /** 1-based. */
  firstLine: number;
}

/**
 * The lines of `log` that begin at or after byte `start`. The rest of a line that began before
 * `start` is left out. So is a final line with no newline yet, because it may still be written
 * and would be cut short: pass `complete` once the log is final (the stack has stopped), as the
 * run-level sweep does, to keep it. A per-test slice leaves it for that sweep.
 */
export function logSlice(log: Buffer, start = 0, { complete = false } = {}): LogSlice {
  let from = Math.min(start, log.length);
  if (from > 0 && log[from - 1] !== 0x0a) {
    const next = log.indexOf(0x0a, from);
    from = next === -1 ? log.length : next + 1;
  }
  const end = complete ? log.length : log.lastIndexOf(0x0a) + 1;
  let firstLine = 1;
  for (let at = log.indexOf(0x0a); at !== -1 && at < from; at = log.indexOf(0x0a, at + 1)) {
    firstLine++;
  }
  const text = end > from ? log.subarray(from, end).toString("utf8").replace(/\n$/, "") : undefined;
  return { lines: text === undefined ? [] : text.split("\n"), firstLine };
}

/**
 * A saved mail as two captures, `<point> headers` (unfolded) and `<point> body`, so a finding says
 * which part it is in: decision 0012 allows an emailed link's secret in its notice's body only.
 * The scan decodes the body (quoted-printable, base64) and RFC 2047 words in the headers itself.
 */
export function mailCaptures(point: string, bytes: Buffer): Capture[] {
  const text = bytes.toString("latin1");
  const end = /\r?\n\r?\n/.exec(text);
  const headers = text.slice(0, end?.index).replace(/\r?\n(?=[ \t])/g, "");
  return [
    { point: `${point} headers`, bytes: Buffer.from(headers, "latin1") },
    {
      point: `${point} body`,
      bytes: end ? bytes.subarray(end.index + end[0].length) : Buffer.alloc(0),
    },
  ];
}

/** One capture per line of a log slice, at points such as `observations/run/server.stdout.log:7`. */
export function logCaptures(file: string, slice: LogSlice): Capture[] {
  return slice.lines.map((line, index) => ({
    point: `${file}:${slice.firstLine + index}`,
    bytes: Buffer.from(line),
  }));
}

/** What replaces the one copy of each link that a command may print on stdout. */
export const linkPlaceholder = "<link>";

/**
 * What replaces every copy of a `--to` name in a command's output (decision 0078), or of the
 * file's name on the menu's screen.
 */
export const namePlaceholder = "<name>";

/**
 * One capture per line of a command's output, at points such as `command stdout:1` and
 * `command stderr:3`, after `prefix`. The command prints each link on stdout once (decisions 0041
 * and 0070), so the first exact copy of each of `links` there is replaced with `linkPlaceholder`
 * before the scan. A second copy, or a link's secret on its own anywhere, is still found. stderr
 * is never masked for links. The command writes its `--to` names to stdout and stderr, and only
 * there (decisions 0070 and 0078), so every copy of each of `names` is replaced with
 * `namePlaceholder` in both, after the links. A watched name then fails the check anywhere else.
 * A final newline ends the last line rather than starting an empty one.
 */
export function commandOutputCaptures(
  prefix: string,
  output: { stdout: string; stderr: string },
  links?: string | readonly string[],
  names: readonly string[] = [],
): Capture[] {
  const masked = typeof links === "string" ? [links] : (links ?? []);
  const linked = masked.reduce(
    (text, link) => (link ? text.replace(link, () => linkPlaceholder) : text),
    output.stdout,
  );
  const unnamed = (text: string) =>
    names.reduce((out, name) => (name ? out.replaceAll(name, () => namePlaceholder) : out), text);
  return [
    ...outputLines(`${prefix} stdout`, unnamed(linked)),
    ...outputLines(`${prefix} stderr`, unnamed(output.stderr)),
  ];
}

function outputLines(point: string, text: string): Capture[] {
  if (text === "") {
    return [];
  }
  return text
    .replace(/\n$/, "")
    .split("\n")
    .map((line, index) => ({ point: `${point}:${index + 1}`, bytes: Buffer.from(line) }));
}

const enterScreen = "\x1b[?1049h";
const leaveScreen = "\x1b[?1049l";

/**
 * The captures of the `fidant` menu's output, as a pseudo-terminal recorded it (`transcript`, what
 * the command wrote to its terminal), split at the switches to and from the terminal's alternate
 * screen. Decision 0041 counts what the menu draws there as the sender's own, like the address bar
 * of the sender's browser: the link shown after `s`, redrawn every second, and the file's name. So
 * inside the alternate screen every exact copy of each of `links` becomes `linkPlaceholder` and
 * every copy of each of `names` `namePlaceholder`; a link's secret or key anywhere but in a whole
 * shown link is still found. Outside it, the scrollback (the summary written after the menu) is
 * masked not at all: 0041 says it holds names and outcomes, never a link. The command's stderr is
 * not in `transcript`: the harness keeps it out of the terminal (src/terminal.ts), and a spec scans
 * it with no link masked, as `commandOutputCaptures` scans it (decisions 0049 and 0078).
 * A transcript whose last switch enters the alternate screen, as when the menu was killed, counts
 * the rest as the screen.
 *
 * Both parts have their escape sequences stripped, which only removes bytes: the view draws each
 * link and name as one unstyled or wholly styled string, so stripping joins nothing a mask needs.
 * Lines are split at `\r\n`, giving points such as `menu screen:12` and `menu scrollback:1` after
 * `prefix`, numbered across all parts of each kind.
 */
export function menuScreenCaptures(
  prefix: string,
  transcript: string,
  { links = [], names = [] }: { links?: readonly string[]; names?: readonly string[] } = {},
): Capture[] {
  const screen: string[] = [];
  const scrollback: string[] = [];
  let inside = false;
  let rest = transcript;
  while (rest !== "") {
    const switchAt = rest.indexOf(inside ? leaveScreen : enterScreen);
    const part = switchAt === -1 ? rest : rest.slice(0, switchAt);
    (inside ? screen : scrollback).push(stripVTControlCharacters(part));
    if (switchAt === -1) {
      break;
    }
    rest = rest.slice(switchAt + enterScreen.length);
    inside = !inside;
  }
  const mask = (text: string, copies: readonly string[], placeholder: string) =>
    copies.reduce((masked, copy) => (copy ? masked.replaceAll(copy, placeholder) : masked), text);
  // Links first: a name could be part of a link only by chance, and masking it would cut the link.
  const shown = screen.map((part) =>
    mask(mask(part, links, linkPlaceholder), names, namePlaceholder),
  );
  return [
    ...terminalLines(`${prefix} screen`, shown),
    ...terminalLines(`${prefix} scrollback`, scrollback),
  ];
}

function terminalLines(point: string, parts: readonly string[]): Capture[] {
  return parts
    .flatMap((part) => (part === "" ? [] : part.replace(/\r?\n$/, "").split(/\r?\n/)))
    .map((line, index) => ({ point: `${point}:${index + 1}`, bytes: Buffer.from(line) }));
}
