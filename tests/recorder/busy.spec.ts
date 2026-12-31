import { expect, test } from "@playwright/test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openRecording } from "@ba-lab/recorder";
import { type File, site } from "./site.ts";
import { hasExtension, withRecorder } from "./support.ts";

test.skip(!hasExtension, "missing-input: no built extension in .private/extension");

const html = (body: string): File => ({ body: `<!doctype html><html lang="en"><title>Busy</title>${body}</html>` });
const part: File = { body: Buffer.alloc(300_000, "p"), type: "application/octet-stream" };
const framed = Array.from({ length: 6 }, (_, i) => `https://framed-${i}.invalid`);
/** Like a page with many advertisements: frames of other sites and workers appear all the time, and disappear while they still load. */
const busy = site({
  "https://busy.invalid/": html(`<h1>Busy</h1><button>One</button><button>Two</button><script>
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frame = (src) => { const f = document.createElement("iframe"); f.src = src; f.width = 200; f.height = 60; document.body.append(f); return f; };
(async () => { for (let n = 0; ; n += 1) { const f = frame(${JSON.stringify(framed)}[n % 6]); setTimeout(() => f.remove(), [5, 30, 80, 150, 300, 700][n % 6]); await wait(40); } })();
(async () => { for (let n = 0; ; n += 1) { const w = new Worker("/worker.js"); setTimeout(() => w.terminate(), [5, 40, 120][n % 3]); await wait(90); } })();</script>`),
  "https://busy.invalid/worker.js": { body: `for (let i = 0; i < 5; i += 1) fetch("/part.bin?worker=" + i);`, type: "text/javascript" },
  "https://busy.invalid/part.bin": part,
  ...Object.fromEntries(framed.flatMap((host, i) => [
    [`${host}/`, html(`<button>Framed</button><script>for (let i = 0; i < 5; i += 1) fetch("/part.bin?part=" + i); if (${i} % 2) setTimeout(() => { location.href = "${framed[(i + 1) % 6]}"; }, 60);</script>`)],
    [`${host}/part.bin`, part],
  ])),
});

test("Stop comes to an end while frames and workers disappear, and the panel says what it did", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "journey-recordings-"));
  try {
    await withRecorder(busy, async (lab) => {
      const panel = await lab.panel();
      await panel.click("Record");
      await panel.shows("Recording");
      for (const key of ["Tab", "Tab", "Shift+Tab", "Tab"]) { await lab.page.waitForTimeout(700); await lab.page.keyboard.press(key); }
      await panel.click("Stop");
      // Chrome never answers a question to a frame that has gone. One such question would keep it here for ever.
      await panel.shows("Please review", 15_000);
      await panel.click("What happened after Stop");
      for (const line of [/Last steps: (\d+) of \1 frames/, /Remaining files from Chrome: (\d+) of \1/, /Search for private values: (\d+) of \1 files/, /Check of addresses and requests: (\d+) of \1 files/, /Questions for you/]) await panel.shows(line);
      await panel.click("Save");
      await panel.shows("Saved as busy-invalid-");
    }, { recordings: folder });
    const { file } = openRecording(folder, readdirSync(folder)[0]!);
    expect(file.steps.map((s) => s.action)).toMatchObject(["Tab", "Tab", "Tab", "Tab"].map((key) => ({ kind: "key", key })));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
