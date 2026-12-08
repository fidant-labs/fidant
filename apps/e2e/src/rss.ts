import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface ProcessInfo {
  pid: number;
  ppid: number;
  /** The `stat` column, such as `S`, `Ssl` or `?NE`. */
  state: string;
  rssBytes: number;
  command: string;
}

/** Parses `ps -A -o pid=,ppid=,stat=,rss=,comm=` output. RSS is in KiB; the command may contain spaces. */
export function parsePs(text: string): ProcessInfo[] {
  const processes: ProcessInfo[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (match?.[1] && match[2] && match[3] && match[4] && match[5]) {
      processes.push({
        pid: Number(match[1]),
        ppid: Number(match[2]),
        state: match[3],
        rssBytes: Number(match[4]) * 1024,
        command: match[5],
      });
    }
  }
  return processes;
}

/**
 * Whether a process has exited or is exiting: a zombie (`Z`) or dead (`X`) process, or one that
 * macOS marks as trying to exit (`E`). Such a process holds no memory, and under load the `ps`
 * runs of earlier samples linger like this until Node reaps them, under a name that isn't `ps`.
 */
export function exited(info: ProcessInfo): boolean {
  return /^[ZX]|E/.test(info.state);
}

/** The processes below `root` in the process tree, without `root` itself. */
export function descendants(processes: readonly ProcessInfo[], root: number): ProcessInfo[] {
  const children = Map.groupBy(processes, (info) => info.ppid);
  const found: ProcessInfo[] = [];
  const stack = [...(children.get(root) ?? [])];
  for (let info = stack.pop(); info; info = stack.pop()) {
    found.push(info);
    stack.push(...(children.get(info.pid) ?? []));
  }
  return found;
}

export interface RssWindow {
  baselineBytes: number;
  peakBytes: number;
  /** The most processes counted in one sample. */
  processes: number;
  samples: number;
}

/**
 * Takes the summed RSS of the processes this one started, such as a worker's browser, or with
 * `root` of that process and the processes it started, as the baseline, then samples it every
 * second until `end()`, which throws the error of the first sample that failed.
 */
export async function sampleRss(root?: number): Promise<{ end(): Promise<RssWindow> }> {
  const first = await treeRss(root);
  const window: RssWindow = {
    baselineBytes: first.bytes,
    peakBytes: first.bytes,
    processes: first.processes,
    samples: 1,
  };
  const sample = async () => {
    const { bytes, processes } = await treeRss(root);
    window.peakBytes = Math.max(window.peakBytes, bytes);
    window.processes = Math.max(window.processes, processes);
    window.samples++;
  };
  let sampling: Promise<void> | undefined;
  let failed: unknown;
  const timer = setInterval(() => {
    sampling ??= sample()
      .catch((error: unknown) => {
        failed ??= error;
      })
      .finally(() => {
        sampling = undefined;
      });
  }, 1_000);
  timer.unref();
  return {
    async end() {
      clearInterval(timer);
      await sampling;
      if (failed) {
        throw failed;
      }
      await sample();
      return window;
    },
  };
}

async function treeRss(root?: number): Promise<{ bytes: number; processes: number }> {
  const { stdout } = await run("ps", ["-A", "-o", "pid=,ppid=,stat=,rss=,comm="]);
  const all = parsePs(stdout);
  // ps itself is a child of this process while it runs.
  const tree = [
    ...all.filter((info) => info.pid === root),
    ...descendants(all, root ?? process.pid),
  ].filter((info) => !exited(info) && !/(^|\/)ps$/.test(info.command));
  return { bytes: tree.reduce((sum, info) => sum + info.rssBytes, 0), processes: tree.length };
}
