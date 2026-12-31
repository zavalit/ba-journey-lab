import { expect, test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { type File, sha256, site } from "./site.ts";
import { hasExtension, withRecorder } from "./support.ts";

test.skip(!hasExtension, "missing-input: no built extension in .private/extension");
const MB = 1_000_000;

test("large files arrive intact, and one above the limit is listed without its content", async () => {
  const letters = "Grüße 😀 ".repeat(1_500_000).slice(0, 15 * MB);
  const files: Record<string, File> = {
    "https://large.invalid/forty.bin": { body: randomBytes(40 * MB), type: "application/octet-stream" },
    ...Object.fromEntries([1, 2, 3].map((n) => [`https://large.invalid/twenty-${n}.bin`, { body: randomBytes(20 * MB), type: "application/octet-stream" }])),
    "https://large.invalid/letters.txt": { body: letters, type: "text/plain;charset=utf-8" },
    "https://large.invalid/too-large.bin": { body: Buffer.alloc(70 * MB, "x"), type: "application/octet-stream" },
  };
  const capture = site({
    "https://large.invalid/": { body: `<!doctype html><html lang="en"><title>Large</title><h1>Loading</h1><script>(async () => {
  for (const u of ${JSON.stringify(Object.keys(files))}) { const reader = (await fetch(u)).body.getReader(); while (!(await reader.read()).done); }
  document.querySelector("h1").textContent = "Loaded"; })();</script></html>` },
    ...files,
  });
  await withRecorder(capture, async (lab) => {
    await expect(lab.page.locator("h1")).toHaveText("Loaded", { timeout: 30_000 });
    await lab.record();
    await expect(lab.page.locator("h1")).toHaveText("Loaded", { timeout: 60_000 });
    expect(await lab.stop()).toMatchObject({ state: "done", saved: { leftOut: 2 } });
    const { resources } = lab.arrived()!;
    const found = (url: string) => resources.filter((r) => r.request.url === url).map((r) => r.sha256 ?? r.missing);
    for (const [url, { body }] of Object.entries(files)) expect.soft(found(url), url).toEqual([url.includes("too-large") ? "too-large" : sha256(body)]);
  }, { bodies: false });
});
