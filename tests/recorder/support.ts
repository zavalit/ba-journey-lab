import type { Capture } from "@ba-lab/capture";
import type { Fixture } from "@ba-lab/fixtures";
import { openPort, type Origin, serveOrigin } from "@ba-lab/local-runtime";
import { extensionId, register } from "@ba-lab/recorder";
import { type BrowserContext, chromium, expect, type Page, type Worker } from "@playwright/test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Panel } from "./panel.ts";
import { nobody } from "./site.ts";

/** The built extension. It comes from another repository, so a machine may not have it. */
const link = path.resolve(import.meta.dirname, "../../.private/extension");
export const hasExtension = existsSync(path.join(link, "manifest.json"));

export type Arrived = Readonly<{
  page: string; steps: readonly any[]; storage: readonly string[]; maxRss: number;
  environment: Readonly<{ scaleFactor: number; viewport: Readonly<{ width: number; height: number }> }>;
  resources: readonly Readonly<{
    kind: string; size: number; length: number | null; sha256: string | null; body?: string; missing?: string; rawHeaders: boolean;
    request: Readonly<{ method: string; url: string; headers: Readonly<Record<string, string>>; body: string | null }>;
    response: Readonly<{ status: number; mimeType: string; headers: Readonly<Record<string, string>> }> | null;
  }>[];
}>;
export type Status = Readonly<{ state: string; reason?: string; detail?: string; saved?: unknown; counts?: Readonly<{ files: number; bytes: number; missing: number; steps: number }> }>;

export type Lab = Readonly<{
  context: BrowserContext; worker: Worker; origin: Origin; profile: string;
  /** The page, in a private window. */
  page: Page;
  /** What the program of the tests wrote, or null if it wrote nothing. */
  arrived(): Arrived | null;
  panel(): Promise<Panel>;
  status(): Promise<Status>;
  record(): Promise<void>;
  /** Ends the recording and saves it without any answer. */
  stop(): Promise<Status>;
}>;

type Options = Readonly<{ create?: () => Fixture; args?: readonly string[]; bodies?: boolean;
  /** Where the real receiving program keeps recordings. Without it, the program of the tests writes what arrived. */
  recordings?: string }>;

/** Runs `work` with an invented website in a private window, a new profile that knows a receiving program, and the extension. */
export async function withRecorder(capture: Capture, work: (lab: Lab) => Promise<void>, { create = nobody, args = [], bodies = true, recordings }: Options = {}): Promise<void> {
  const profile = mkdtempSync(path.join(tmpdir(), "journey-recorder-"));
  const report = path.join(profile, "experiment.json");
  if (recordings) register(profile, profile, path.resolve(import.meta.dirname, "../../packages/recorder/src/bin/host.ts"), { JOURNEY_RECORDINGS: recordings });
  else register(profile, profile, path.join(import.meta.dirname, "program.ts"), { JOURNEY_RECORDER_EXPERIMENT: report, ...(bodies && { JOURNEY_RECORDER_EXPERIMENT_BODIES: "1" }) });
  const startUrl = capture.manifest.source.page;
  const origin = await serveOrigin({ startUrl }, capture, create, openPort());
  const extension = realpathSync(link);
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, viewport: null, locale: "en-US", proxy: { server: origin.proxy.server },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, `--ignore-certificate-errors-spki-list=${origin.proxy.publicKey}`, "--lang=en-US", ...args],
  });
  try {
    const worker = await allowed(context);
    const [page] = await Promise.all([
      context.waitForEvent("page"),
      worker.evaluate((url) => (globalThis as any).chrome.windows.create({ incognito: true, url, width: 1100, height: 900 }).then(() => undefined), origin.url),
    ]);
    // The way in replaces its own address, which can interrupt a wait for the navigation.
    await expect.poll(() => page.url()).toBe(startUrl);
    await page.waitForLoadState();
    const status = () => worker.evaluate(() => (globalThis as any).recorder.status as Status);
    await work({
      context, page, worker, origin, profile, status,
      panel: () => Panel.open(context, page),
      arrived: () => (existsSync(report) ? (JSON.parse(readFileSync(report, "utf8")) as Arrived) : null),
      record: () => recordIn(worker, page.url()),
      stop: async () => {
        await worker.evaluate(() => (globalThis as any).recorder.stop());
        await saveIn(worker);
        return status();
      },
    });
  } finally {
    await context.close();
    await origin.close();
    rmSync(profile, { recursive: true, force: true });
  }
}
export const recordIn = (worker: Worker, address: string): Promise<void> =>
  worker.evaluate(async (url) => {
    const { chrome, recorder } = globalThis as any;
    await recorder.record((await chrome.tabs.query({})).find((t: { url?: string; incognito: boolean }) => t.incognito && t.url === url).id);
  }, address);
export const saveIn = (worker: Worker): Promise<void> => worker.evaluate(() => (globalThis as any).recorder.save({ name: "experiment", answers: {}, without: [] }));

/** Lets the extension into private windows, as a person does in its settings. Chrome starts it again for that. */
async function allowed(context: BrowserContext): Promise<Worker> {
  const isReady = (worker: Worker) => expect.poll(() => worker.evaluate(() => Boolean((globalThis as any).recorder)).catch(() => false), { timeout: 15_000 }).toBe(true);
  const first = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  // Changed while the extension is still starting, the setting would be stored without a new start.
  await isReady(first);
  const settings = await context.newPage();
  await settings.goto("chrome://extensions/");
  // As in the browser of anybody who loads an extension from a folder. Otherwise Chrome does not bring it back after a reload.
  await settings.evaluate(() => (globalThis as any).chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  const [worker] = await Promise.all([
    context.waitForEvent("serviceworker"),
    settings.evaluate((id) => (globalThis as any).chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, incognitoAccess: true }), extensionId),
  ]);
  await isReady(worker);
  await settings.close();
  return worker;
}
