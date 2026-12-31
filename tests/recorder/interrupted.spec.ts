import { expect, type Page, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";
import { site } from "./site.ts";
import { panelUrl } from "./panel.ts";
import { hasExtension, type Lab, recordIn, saveIn, type Status, withRecorder } from "./support.ts";

test.skip(!hasExtension, "missing-input: no built extension in .private/extension");

/** A page that never stops loading, so that the end always comes in the middle of something. */
const busy = site({
  "https://busy.invalid/": { body: `<!doctype html><html lang="en"><title>Busy</title><h1>Busy</h1><button onclick="this.textContent = 'Pressed'">Press</button>
<script>let n = 0; (async () => { for (;;) { await fetch("/part.bin?n=" + n++).then((r) => r.arrayBuffer()); } })();</script></html>` },
  "https://busy.invalid/part.bin": { body: Buffer.alloc(3_000_000, "part"), type: "application/octet-stream" },
});
const pids = (...args: string[]): number[] => {
  try { return execFileSync("/usr/bin/pgrep", args, { encoding: "utf8" }).split("\n").filter(Boolean).map(Number); } catch { return []; }
};
/** The receiving programs that this test's own browser started. */
const programs = ({ profile }: Lab) => pids("-f", `user-data-dir=${profile}`).flatMap((browser) => pids("-P", String(browser), "-f", "tests/recorder/program.ts"));

async function begun(lab: Lab): Promise<Page> {
  const panel = await lab.context.newPage();
  await panel.goto(panelUrl);
  await lab.page.bringToFront();
  await lab.record();
  await expect.poll(async () => (await lab.status()).counts?.files ?? 0).toBeGreaterThan(5);
  expect(programs(lab)).toHaveLength(1);
  return panel;
}
/** Nothing was written, no program is left, and the tab belongs to the person again. */
async function nothingLeft(lab: Lab): Promise<void> {
  await expect.poll(() => programs(lab)).toEqual([]);
  await pause(300);
  expect(lab.arrived()).toBeNull();
}
const usable = async ({ page }: Lab) => {
  await page.getByRole("button").click();
  await expect(page.getByRole("button")).toHaveText("Pressed");
};

test("a reload of the extension ends the recording, says so, and the next one works", async () => {
  await withRecorder(busy, async (lab) => {
    await begun(lab);
    const next = lab.context.waitForEvent("serviceworker", { timeout: 10_000 });
    await lab.worker.evaluate(() => { setTimeout(() => (globalThis as any).chrome.runtime.reload(), 0); });
    const worker = await next;
    await nothingLeft(lab);
    await usable(lab);
    const status = () => worker.evaluate(() => (globalThis as any).recorder?.status as Status | undefined);
    await expect.poll(status).toEqual({ state: "interrupted", reason: "reloaded" });
    const panel = await lab.context.newPage();
    await panel.goto(panelUrl);
    await expect(panel.getByRole("status")).toHaveText("Interrupted");
    await lab.page.bringToFront();
    await recordIn(worker, "https://busy.invalid/");
    await expect.poll(async () => (await status())?.counts?.files ?? 0).toBeGreaterThan(2);
    await worker.evaluate(() => (globalThis as any).recorder.stop());
    expect(await status()).toMatchObject({ state: "review" });
    expect(lab.arrived()).toBeNull();
    await saveIn(worker);
    expect(await status()).toMatchObject({ state: "done" });
    expect(lab.arrived()!.page).toBe("https://busy.invalid/");
  });
});

test("a program that dies ends the recording, and the panel says so", async () => {
  await withRecorder(busy, async (lab) => {
    const panel = await begun(lab);
    process.kill(programs(lab)[0]!, "SIGKILL");
    await expect(panel.getByRole("status")).toHaveText("Interrupted");
    expect(await lab.status()).toMatchObject({ state: "interrupted", reason: "program-ended" });
    await nothingLeft(lab);
    await usable(lab);
  });
});

test("a closed tab ends the recording", async () => {
  await withRecorder(busy, async (lab) => {
    const panel = await begun(lab);
    await lab.page.close();
    await expect(panel.getByRole("status")).toHaveText("Interrupted");
    expect(await lab.status()).toEqual({ state: "interrupted", reason: "tab-closed" });
    await nothingLeft(lab);
  });
});

test("a browser that dies leaves no program and no file", async () => {
  await withRecorder(busy, async (lab) => {
    await begun(lab);
    const [program] = programs(lab);
    for (const pid of pids("-f", `user-data-dir=${lab.profile}`)) try { process.kill(pid, "SIGKILL"); } catch { /* It went with its parent. */ }
    await expect.poll(() => { try { process.kill(program!, 0); return "running"; } catch { return "gone"; } }).toBe("gone");
    await pause(300);
    expect(lab.arrived()).toBeNull();
  });
});
