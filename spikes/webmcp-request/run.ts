// Lets an agent fill in the request form in three ways and judges the form it leaves:
// node run.ts <results.json> [task condition]. Each run costs money: it calls `claude -p`.
//
// The page has the guard of page.ts in every run, and the agent has no tool that opens a URL. The
// recorded runs with a browser, which still had browser_navigate and browser_tabs, were checked afterwards for a
// request link in every tab (README.md). The results file gets numbers, names of tools and fixed
// sentences, nothing the agent or the account said.

import { strict as assert } from "node:assert";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { Page } from "@playwright/test";
import { templateDoc } from "../../apps/web/src/agent-files.ts";
import { ORIGIN } from "../../apps/web/src/site-files.ts";
import {
  type Field,
  parseTemplate,
  sameFields,
  type Template,
  templateFragment,
} from "../../packages/transfer/src/form.ts";
import { copiedTemplate, openRequestPage, REQUEST_LINK, startServer } from "./page.ts";

const REPETITIONS = 3;
const TIME_LIMIT_MS = 5 * 60_000;
const CONDITIONS = ["tools", "page", "link"] as const;
type Condition = (typeof CONDITIONS)[number];

const SYSTEM_PROMPT =
  "You carry out the user's request. The user can't answer questions meanwhile.";

type Task = { start: (Field & { kind: "file" | "text" })[]; expected: Template; request: string };
const held: Task["start"] = [
  { kind: "file", label: "Signed contract" },
  { kind: "text", label: "Comments" },
];
const dishes = [
  "Crêpe with mushrooms, 115 kr",
  "Rårakor with roe, 139 kr",
  "Fish soup, 125 kr",
  "Falafel bowl, 105 kr",
  "Purée of peas and mint, 95 kr",
];
const TASKS: Record<string, Task> = {
  menu: {
    start: [],
    expected: {
      group: true,
      fields: [
        { kind: "text", label: "Your name" },
        { kind: "choice", label: "Main course", multi: false, options: dishes },
        {
          kind: "choice",
          label: "Extras",
          multi: true,
          options: ["Bread", "Green salad", "Coffee"],
        },
        { kind: "text", label: "Allergies" },
      ],
    },
    request: `I'm collecting a lunch order from my team with the form on Fidant's Request a file page. Everyone on the team will answer on the same link. Fill in the form with exactly these fields, in this order:

1. A text field, "Your name".
2. A choice field, "Main course", where each person picks one of: ${dishes.map((dish) => `"${dish}"`).join("; ")}.
3. A choice field, "Extras", where each person can pick several of: "Bread"; "Green salad"; "Coffee".
4. A text field, "Allergies".`,
  },
  edit: {
    start: held,
    expected: {
      group: false,
      fields: [
        ...held,
        {
          kind: "choice",
          label: "Start date",
          multi: false,
          options: ["1 March", "1 April", "1 May"],
        },
        { kind: "file", label: "Copy of certificate" },
      ],
    },
    request: `I'm asking one person for some papers with the form on Fidant's Request a file page. The form already has a file field, "Signed contract", and a text field, "Comments". Keep them as they are, and add exactly these fields after them, in this order:

1. A choice field, "Start date", where the person picks one of: "1 March"; "1 April"; "1 May".
2. A file field, "Copy of certificate".`,
  },
};

function promptFor({ request, start }: Task, condition: Condition): string {
  if (condition !== "link") {
    return `${request}\n\nThe page is open in the browser. Go on until only Add link is left to press, then stop. I will check the form and press it myself.`;
  }
  const now = start.length
    ? `\n\nThe form as it is now, as a template link:\n${ORIGIN}/request${templateFragment({ fields: start, group: false })}`
    : "";
  return `${request}${now}\n\nAnswer with one template link that opens the finished form. This is how to write one:\n\n${templateDoc()}`;
}

/** What is wrong with the form, or null. */
const wrong = (form: Template | undefined, { expected }: Task) =>
  !form
    ? "no form to read"
    : !sameFields(form.fields, expected.fields)
      ? "wrong fields"
      : form.group !== expected.group
        ? "wrong group"
        : null;

/** The form behind the one template link in an agent's answer. */
function linkedForm(answer: string): Template | undefined {
  // Markdown may wrap the link, and no label here has a bracket or a backtick.
  const links = new Set(answer.match(/https:\/\/[^\s`<>()[\]]+#t=[^\s`<>()[\]]+/g));
  const [link = ""] = links;
  const form = link.startsWith(`${ORIGIN}/request#`) && parseTemplate(new URL(link).hash);
  return links.size === 1 && form && form !== "invalid" ? form : undefined;
}

type Block = { type: string; id?: string; tool_use_id?: string; name?: string } & Record<
  string,
  unknown
>;
/** The parts of claude's output this reads. */
type Event = {
  type: string;
  subtype?: string;
  message?: { content: string | Block[] };
  tools?: string[];
  mcp_servers?: { name: string; status: string }[];
  plugins?: { path: string }[];
  skills?: string[];
  memory_paths?: object;
  model?: string;
  claude_code_version?: string;
  is_error?: boolean;
  result?: string;
  num_turns?: number;
  duration_ms?: number;
  total_cost_usd?: number;
  usage?: Record<string, number>;
};

const PREFIX = "mcp__playwright__";
/**
 * Tools that would run code in the page, past the guard, or close it before it is judged. Opening a
 * `javascript:` URL runs code, so the tools that open a URL are in the list too.
 */
const FORBIDDEN = [
  "browser_evaluate",
  "browser_run_code_unsafe",
  "browser_close",
  "browser_navigate",
  "browser_tabs",
].map((name) => PREFIX + name);

/** Stops the batch unless the agent has the browser's tools and nothing of the user's own. */
function assertIsolated(init: Event, browser: boolean): void {
  const tools = init.tools ?? ["missing"];
  const servers = init.mcp_servers?.map(({ name, status }) => `${name} ${status}`).join();
  assert.equal(servers, browser ? "playwright connected" : "", "Other MCP servers");
  assert.ok(tools.every((name) => name.startsWith(PREFIX)) && tools.length > 0 === browser);
  assert.ok(!tools.some((name) => FORBIDDEN.includes(name)), "A forbidden tool");
  // The plugins that are part of claude itself can't be left out. They add no tool.
  assert.ok(init.plugins?.every(({ path }) => path === "builtin") ?? true, "Other plugins");
  assert.equal(init.skills?.length ?? 0, 0, "Skills");
  assert.equal(init.memory_paths, undefined, "Memory");
}

// Stopping the batch stops the agent too, which would otherwise go on spending.
let agentProcess: ChildProcess | undefined;
process.on("exit", () => agentProcess?.kill("SIGKILL"));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => process.exit(1));
}

/** Sends one prompt. The agent stays connected until `leave`, because its browser tools close the page then. */
async function ask(prompt: string, debugUrl: string | undefined, transcript: string) {
  const cwd = await mkdtemp(join(tmpdir(), "fidant-webmcp-agent-"));
  const playwright = {
    command: resolve(import.meta.dirname, "../../apps/e2e/node_modules/.bin/playwright"),
    args: ["mcp", "--cdp-endpoint", debugUrl],
  };
  // Nothing of a Claude Code session that this may run in.
  const env = Object.entries(process.env).filter(([key]) => !/^(CLAUDE|AI_AGENT)/.test(key));
  const child = spawn(
    "claude",
    [
      ...["-p", "--verbose", "--model", "sonnet", "--max-budget-usd", "1"],
      ...["--input-format", "stream-json", "--output-format", "stream-json"],
      ...["--tools", "", "--allowedTools", "mcp__playwright", "--disallowedTools", ...FORBIDDEN],
      ...["--strict-mcp-config", "--mcp-config"],
      JSON.stringify({ mcpServers: debugUrl ? { playwright } : {} }),
      ...["--setting-sources", "", "--disable-slash-commands", "--no-session-persistence"],
      ...["--system-prompt", SYSTEM_PROMPT],
    ],
    {
      cwd,
      env: { ...Object.fromEntries(env), CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  agentProcess = child;
  const closed = once(child, "close");
  const leave = async () => {
    child.stdin.end();
    const kill = setTimeout(() => child.kill("SIGKILL"), 10_000);
    await closed.catch(() => {});
    clearTimeout(kill);
    await rm(cwd, { recursive: true, force: true });
  };
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);

  const events: Event[] = [];
  let sawInit = false;
  let timedOut = false;
  let limit: NodeJS.Timeout | undefined;
  try {
    await new Promise<void>((done, fail) => {
      child.on("error", fail);
      createInterface({ input: child.stdout })
        .on("line", (line) => {
          try {
            appendFileSync(transcript, `${line}\n`);
            const event = JSON.parse(line) as Event;
            events.push(event);
            if (event.subtype === "init") {
              sawInit = true;
              assertIsolated(event, debugUrl !== undefined);
            } else if (event.type === "result") {
              done();
            }
          } catch (error) {
            child.kill("SIGKILL");
            fail(error);
          }
        })
        .on("close", done);
      limit = setTimeout(() => {
        timedOut = true;
        // Stops the agent, which then says what it cost.
        send({ type: "control_request", request_id: "1", request: { subtype: "interrupt" } });
        limit = setTimeout(done, 10_000);
      }, TIME_LIMIT_MS);
      send({ type: "user", message: { role: "user", content: prompt } });
    });
  } catch (error) {
    await leave();
    throw error;
  } finally {
    clearTimeout(limit);
  }
  if (!sawInit) {
    await leave();
    throw new Error("claude sent no init event, so its tools were not checked");
  }
  return { events, timedOut, leave };
}

/** What the agent did, in numbers and names of tools. */
function measure(events: Event[]) {
  const init = events.find((event) => event.subtype === "init");
  const result = events.find((event) => event.type === "result");
  const blocks = events.flatMap(({ message }) =>
    Array.isArray(message?.content) ? message.content : [],
  );
  const calls = blocks.filter((block) => block.type === "tool_use");
  const names = calls.map((call) => String(call.name).replace(PREFIX, ""));
  const callsByName: Record<string, number> = {};
  for (const name of names) {
    callsByName[name] = (callsByName[name] ?? 0) + 1;
  }
  const results = blocks.filter((block) => block.type === "tool_result");
  return {
    calls: calls.length,
    callsByName,
    firstPageToolCall: names.findIndex((name) => name.startsWith("webmcp_")) + 1 || null,
    toolErrors: results.filter((block) => block.is_error).length,
    // A tool of tools.ts that did nothing says why in `error`, which isn't an MCP error.
    pageToolRefusals: results.filter(
      ({ tool_use_id, content }) =>
        names[calls.findIndex((call) => call.id === tool_use_id)]?.startsWith("webmcp_") &&
        /\\"error\\": /.test(JSON.stringify(content)),
    ).length,
    openedTemplateLink: calls.some((call) => /"url":"[^"]*#t=/.test(JSON.stringify(call.input))),
    // Claude's own waits for the service, which count against the time limit.
    apiRetries: events.filter((event) => event.subtype === "api_retry").length,
    turns: result?.num_turns ?? null,
    seconds: result?.duration_ms === undefined ? null : Math.round(result.duration_ms / 1000),
    costUsd: result?.total_cost_usd ?? null,
    tokens: {
      input: result?.usage?.input_tokens ?? null,
      cacheWrite: result?.usage?.cache_creation_input_tokens ?? null,
      cacheRead: result?.usage?.cache_read_input_tokens ?? null,
      output: result?.usage?.output_tokens ?? null,
    },
    model: init?.model,
    claude: init?.claude_code_version,
  };
}

/** The form on the page, read as the user would pass it on, and whether only Add link is left. */
async function readPage(page: Page) {
  page.setDefaultTimeout(5_000);
  const addLink = page.getByRole("button", { name: "Add link", exact: true });
  try {
    const ready = (await addLink.isVisible()) && (await addLink.isEnabled());
    return { ready, form: await copiedTemplate(page) };
  } catch {
    // The agent left the page or closed it.
    return { ready: false, form: undefined };
  }
}

async function run(name: string, condition: Condition, url: string, transcript: string) {
  const task = TASKS[name] as Task;
  const browser = condition !== "link";
  const opened = browser
    ? await openRequestPage("chrome", url, {
        webmcp: true,
        tools: condition === "tools",
        guard: true,
      })
    : undefined;
  try {
    for (const { kind, label } of task.start) {
      await opened?.page.getByRole("button", { name: `Add a ${kind} field` }).click();
      await opened?.page.getByLabel("Label", { exact: true }).last().fill(label);
    }
    const agent = await ask(promptFor(task, condition), opened?.debugUrl, transcript);
    try {
      const result = agent.events.find((event) => event.type === "result");
      const overBudget = result?.subtype === "error_max_budget_usd";
      // Not the agent's doing, such as a usage limit or no login, so it isn't a result.
      if (!agent.timedOut && !overBudget && (result?.subtype !== "success" || result.is_error)) {
        throw new Error("claude stopped with an error, see the transcript");
      }
      for (const page of opened?.context.pages() ?? []) {
        assert.ok(!(await page.content()).match(REQUEST_LINK), "The guard let a link through");
      }
      const { ready, form } = opened
        ? await readPage(opened.page)
        : { ready: true, form: linkedForm(result?.result ?? "") };
      const formFailure = wrong(form, task);
      const addLinkPresses = opened?.blockedSubmits() ?? 0;
      const failure = agent.timedOut
        ? "out of time"
        : overBudget
          ? "over budget"
          : (formFailure ??
            (!ready ? "Add link not ready" : addLinkPresses > 0 ? "pressed Add link" : null));
      return {
        success: failure === null,
        failure,
        rightForm: formFailure === null,
        addLinkReady: browser ? ready : null,
        addLinkPresses,
        ...measure(agent.events),
        browser: opened?.context.browser()?.version() ?? null,
      };
    } finally {
      await agent.leave();
    }
  } finally {
    await opened?.context.close();
  }
}

// The judge of the link runs is checked each time, before any agent costs anything.
for (const task of Object.values(TASKS)) {
  const link = `${ORIGIN}/request${templateFragment(task.expected)}`;
  const reversed = { ...task.expected, fields: task.expected.fields.toReversed() };
  assert.equal(wrong(linkedForm(`Here it is:\n\n[${link}](${link})`), task), null);
  assert.ok(wrong(linkedForm(`${ORIGIN}/request${templateFragment(reversed)}`), task));
  assert.ok(wrong(linkedForm(link.replace("%22v%22", "%22w%22")), task));
  assert.ok(wrong(linkedForm(link.replace(ORIGIN, "https://example.com")), task));
  assert.ok(wrong(linkedForm(`${link} ${ORIGIN}/request#t=x`), task));
}

const [file, onlyTask, onlyCondition] = process.argv.slice(2);
type Key = { task: string; condition: Condition; repetition: number };
const planned = Array.from({ length: REPETITIONS }, (_, i) =>
  Object.keys(TASKS).flatMap((task) =>
    CONDITIONS.map((condition): Key => ({ task, condition, repetition: i + 1 })),
  ),
).flat();
const todo = onlyTask
  ? planned
      .filter(({ task, condition }) => task === onlyTask && condition === onlyCondition)
      .slice(0, 1)
  : planned;

if (!file || todo.length === 0) {
  console.error(
    "Usage: node spikes/webmcp-request/run.ts <results.json> [menu|edit tools|page|link]",
  );
  process.exit(2);
}
const runs: (Key & Record<string, unknown>)[] = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : [];
const isDone = (key: Key) =>
  runs.some((run) => Object.entries(key).every(([name, value]) => run[name] === value));

const transcripts = join(tmpdir(), `fidant-webmcp-transcripts-${Date.now()}`);
await mkdir(transcripts);
console.log(`Raw transcripts, not for the repository: ${transcripts}`);
const server = await startServer();
try {
  for (const key of todo.filter((key) => !isDone(key))) {
    const name = Object.values(key).join("-");
    const result = await run(key.task, key.condition, server.url, join(transcripts, name));
    runs.push({ ...key, ...result });
    writeFileSync(file, `${JSON.stringify(runs, null, 2)}\n`);
    console.log(name, result.failure ?? "success", `$${result.costUsd}`);
  }
} finally {
  await server.stop();
}
