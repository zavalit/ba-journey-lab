import type { Fixture } from "@ba-lab/fixtures";
import { describe, type Explain, openPort, serveOrigin, type Traffic, unanswered } from "@ba-lab/local-runtime";
import type { SavedRecording } from "@ba-lab/recorder";
import { chromium, type Page } from "playwright-core";
import { openable } from "./address.ts";

export type Replica = Readonly<{
  page: Page;
  /** Every request and where it ended, those of the browser itself included. */
  traffic: readonly Traffic[];
  /** What the page asked for and the recording has no answer to. */
  unanswered(): ReturnType<typeof unanswered>;
  /** What went wrong in the scripts of the page. */
  errors: readonly string[];
  browserVersion: string;
  close(): Promise<void>;
}>;

const nobody = (): Fixture => ({ name: "nobody", condition: "Signed out", seed: null, routes: [] });
// Nothing is fetched on the browser's own account. The sandbox would refuse it anyway.
const quiet = ["--disable-background-networking", "--no-pings", "--dns-prefetch-disable"];

/** Whether an address belongs to the website that is open in a tab. What advertising asks for is of no use to anybody. */
const siteOf = (url: string): string => (URL.parse(url)?.hostname ?? "").split(".").slice(-2).join(".");

/**
 * Opens a recording at its original address in a browser like the recorded one. The answers come from the recording, through the one
 * port that the sandbox leaves open. `explain` writes what somebody sees who opens a page that was not recorded. `missed`
 * hears at once what else the website itself asked for in vain, because a page may wait for it without an end.
 */
export async function openReplica({ capture, file: { start, environment } }: SavedRecording, { headless, explain, missed }: Readonly<{ headless: boolean; explain?: Explain; missed?: (method: string, url: string) => void }>): Promise<Replica> {
  const startUrl = openable(start);
  const origin = await serveOrigin({ startUrl }, capture, nobody, openPort(), explain);
  const errors: string[] = [];
  const asked = new Set<string>();
  try {
    const browser = await chromium.launch({
      headless, channel: "chromium", proxy: { server: origin.proxy.server }, args: [...quiet, `--ignore-certificate-errors-spki-list=${origin.proxy.publicKey}`],
    });
    try {
      const { language: locale, timezone: timezoneId, viewport, scaleFactor: deviceScaleFactor, userAgent } = environment;
      const context = await browser.newContext({ locale, timezoneId, viewport, deviceScaleFactor, userAgent, serviceWorkers: "block", acceptDownloads: false });
      context.on("request", (request) => { if (/^https?:/.test(request.url())) asked.add(describe(new URL(request.url()))); });
      if (missed) context.on("requestfailed", (request) => {
        const [method, url] = [request.method(), describe(new URL(request.url()))];
        const isMissing = origin.traffic.some((t) => t.outcome === "no-local-answer" && t.method === method && t.url === url);
        if (isMissing && context.pages().some((p) => siteOf(p.url()) === siteOf(request.url()))) missed(method, url);
      });
      context.on("weberror", (error) => errors.push(error.error().message));
      const page = await context.newPage();
      await page.goto(origin.url);
      await page.waitForURL((url) => url.href !== origin.url);
      return {
        page, errors, traffic: origin.traffic, browserVersion: browser.version(),
        unanswered: () => unanswered(origin.traffic.filter((t) => t.outcome === "websocket" || asked.has(t.url))),
        close: async () => { await browser.close(); await origin.close(); },
      };
    } catch (error) {
      await browser.close();
      throw error;
    }
  } catch (error) {
    await origin.close().catch(() => undefined);
    throw error;
  }
}
