import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Command, startCommand } from "../src/command.ts";
import { canaryFile, expect } from "../src/fixtures.ts";
import { download, MiB, sha256Hex, test } from "../src/transfer.ts";

// The `fidant <file>` command (apps/cli) is a sender itself: with -y it prints one link on stdout
// and sends the file over WebRTC to the receive page that opens it (decision 0041). The command is
// a Node process, not a browser. The leak checks scan what the server logs and relays, in the
// server's logs and in the recipient's recorded traffic, with the file and the link's key watched.
//
// The harness records the recipient's page, the server's stdout and stderr and coturn's log, not
// the command's own sockets: its signaling WebSocket and its peer connection's UDP to the
// recipient and to coturn. So the leak checks here don't cover those. FID-566 records the
// signaling half.

// A file of a few bytes, one of several chunks, and one larger than the recipient's credit window
// (128 chunks of 48 KiB, 6 MiB), which the command can send only after a CREDIT past the first.
const cases = [
  { what: "a tiny file", size: 28 },
  { what: "a file", size: 300_001 },
  { what: "a file larger than one credit window", size: 7 * MiB },
];

for (const { what, size } of cases) {
  test(`the fidant command sends ${what} to the receive page`, async ({
    demo,
    leaks,
    canary,
    baseURL,
  }) => {
    // The command names the file by its name on disk and guesses its type from the extension.
    const file = leaks.watch(canaryFile(canary.fork("file"), { size }));
    const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
    let command: Command | undefined;
    try {
      const path = join(dir, file.name);
      await writeFile(path, file.bytes);
      const origin = new URL(baseURL ?? "").origin;
      command = startCommand(origin, path);
      const printed = await command.link;
      const link = new URL(printed);
      expect(link.origin).toBe(origin);
      const secret = link.hash.slice(1);
      expect(secret, "the link's secret").toMatch(/^[A-Za-z0-9_-]{43}$/);
      leaks.watchKey("link secret from the command", secret);

      const recipient = await demo.open("recipient");
      await recipient.goto(printed);
      await expect(recipient.getByText(file.name)).toBeVisible();
      const bytes = await download(recipient, file);
      expect(sha256Hex(bytes)).toBe(sha256Hex(file.bytes));

      const ended = await command.exited;
      expect(ended.code, ended.stderr).toBe(0);
      expect(ended.stderr).toContain("Delivered");
      // The link goes to stdout once, and nowhere else the command writes.
      expect(ended.stdout.trim()).toBe(printed);
      expect(ended.stderr).not.toContain(secret);
    } finally {
      if (command) {
        command.child.kill();
        await command.exited;
      }
      await rm(dir, { recursive: true, force: true });
    }
  });
}

// --wait counts the minutes the link may sit idle, and the window starts again when the recipient
// is offered the file. A recipient who sees Download and never presses it is dropped when it runs
// out: the command ends with an error and the page says the sender is gone, not that the file was
// damaged. FID-587: that wording speaks of a page, which the command doesn't have.
test("the fidant command drops an offer nobody takes within --wait", async ({
  demo,
  leaks,
  canary,
  baseURL,
}) => {
  const file = leaks.watch(canaryFile(canary.fork("file"), { size: 10_001 }));
  const dir = await mkdtemp(join(tmpdir(), "fidant-cli-"));
  let command: Command | undefined;
  try {
    const path = join(dir, file.name);
    await writeFile(path, file.bytes);
    // 0.05 minutes: 3 s.
    command = startCommand(new URL(baseURL ?? "").origin, path, { args: ["--wait", "0.05"] });
    const printed = await command.link;
    leaks.watchKey("link secret from the command", new URL(printed).hash.slice(1));

    const recipient = await demo.open("recipient");
    await recipient.goto(printed);
    await expect(recipient.getByRole("button", { name: "Download" })).toBeVisible();

    const ended = await command.exited;
    expect(ended.code, ended.stderr).toBe(1);
    expect(ended.stderr).toContain("Nobody took the file in time.");
    await expect(
      recipient.getByRole("heading", { name: "The sender's page is closed" }),
    ).toBeVisible();
    await expect(recipient.getByRole("button", { name: "Download" })).toHaveCount(0);
    await expect(recipient.getByText("Something went wrong with the transfer")).toHaveCount(0);
    await expect(recipient.getByText("The file didn't arrive intact")).toHaveCount(0);
  } finally {
    if (command) {
      command.child.kill();
      await command.exited;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
