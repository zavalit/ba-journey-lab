import type { Capture } from "@ba-lab/capture";
import type { Fixture } from "@ba-lab/fixtures";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type BrowserContext, type Page, type Request } from "playwright-core";
import type { Experience } from "./experience.ts";
import { assertIsolated } from "./isolation.ts";
import { decide, describe } from "./routing.ts";

export type Traffic = Readonly<{ outcome: "asset" | "api" | "boundary" | "no-local-answer" | "websocket"; method: string; url: string; type: string }>;

export type Session = Readonly<{
  page: Page;
  context: BrowserContext;
  /** Every request the page made and where it ended. */
  traffic: readonly Traffic[];
  /** Full addresses of navigations that left the capture. Local runs contain only fictional data. */
  boundaries: readonly string[];
  browserVersion: string;
  close(): Promise<void>;
}>;

// A second barrier behind the sandbox: names do not resolve, and nothing is fetched on the browser's own account.
const barrier = ["--host-resolver-rules=MAP * ~NOTFOUND", "--dns-prefetch-disable", "--disable-background-networking", "--no-pings"];

type Launched = Readonly<{ context: BrowserContext; version: string; close(): Promise<void> }>;

async function launch({ locale, timezone, viewport }: Experience["browser"], headless: boolean): Promise<Launched> {
  const browser = await chromium.launch({ headless, args: barrier });
  const context = await browser.newContext({ locale, timezoneId: timezone, viewport, serviceWorkers: "block", acceptDownloads: false });
  return { context, version: browser.version(), close: () => browser.close() };
}

/** Real page zoom, as set in the browser's own settings. It needs a profile and the full Chromium, and the window decides the size of the page. */
async function launchZoomed({ locale, timezone }: Experience["browser"], headless: boolean, zoom: Zoom): Promise<Launched> {
  const profile = mkdtempSync(path.join(tmpdir(), "ba-lab-zoom-"));
  mkdirSync(path.join(profile, "Default"));
  // Chromium stores zoom as a level, where each step is a factor of 1.2.
  writeFileSync(path.join(profile, "Default/Preferences"), JSON.stringify({ partition: { default_zoom_level: { x: Math.log(zoom.factor) / Math.log(1.2) } } }));
  const context = await chromium.launchPersistentContext(profile, {
    headless, channel: "chromium", args: [...barrier, `--window-size=${zoom.window.width},${zoom.window.height}`],
    locale, timezoneId: timezone, viewport: null, serviceWorkers: "block", acceptDownloads: false,
  });
  return {
    context, version: context.browser()?.version() ?? "unknown",
    close: async () => { await context.close(); rmSync(profile, { recursive: true, force: true }); },
  };
}

/** `window` is the outer size of the browser window. */
export type Zoom = Readonly<{ factor: number; window: Readonly<{ width: number; height: number }> }>;

/** Starts a disposable browser on an original address, with every request answered from the capture or the fixture. */
export async function openSession(
  experience: Pick<Experience, "startUrl" | "browser">,
  capture: Capture,
  fixture: Fixture,
  options: Readonly<{ headless: boolean; zoom?: Zoom }>,
): Promise<Session> {
  await assertIsolated();
  const traffic: Traffic[] = [];
  const boundaries: string[] = [];
  const { context, version, close } = options.zoom ? await launchZoomed(experience.browser, options.headless, options.zoom) : await launch(experience.browser, options.headless);

  const seed = fixture.seed?.(Date.now()) ?? null;
  const seeds = (seed?.storage ?? []).map(({ origin, sessionStorage }) => ({ url: `${origin}/__ba-lab-seed`, sessionStorage }));
  await context.routeWebSocket(/.*/, (socket) => {
    traffic.push({ outcome: "websocket", method: "GET", url: describe(new URL(socket.url())), type: "websocket" });
    void socket.close();
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    if (seeds.some((s) => s.url === request.url())) return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
    const url = new URL(request.url());
    const navigation = isDocumentNavigation(request);
    const decision = decide(capture, fixture.routes, { method: request.method(), url, body: request.postData() }, navigation);
    traffic.push({
      outcome: decision.kind === "blocked" ? decision.reason : decision.kind,
      method: request.method(), url: describe(url), type: request.resourceType(),
    });
    switch (decision.kind) {
      case "asset":
        return route.fulfill({ status: decision.asset.status, headers: decision.asset.headers, body: capture.read(decision.asset) });
      case "api": {
        const { status, body, contentType } = decision.answer;
        const origin = request.headers()["origin"];
        return route.fulfill({
          status,
          headers: {
            ...(origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true" } : {}),
            ...(body === undefined ? {} : { "content-type": contentType ?? "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
      }
      case "blocked":
        if (navigation) boundaries.push(url.href);
        // An aborted navigation leaves the current document in place, like a link whose target never answers.
        return route.abort(navigation ? "aborted" : "internetdisconnected");
    }
  });

  const page = await context.newPage();
  if (seed) {
    // State is written before the original page exists, so nothing is added to the tested document.
    await context.addCookies(seed.cookies.map((c) => ({ ...c, sameSite: "Lax" as const, secure: false })));
    if (seeds[0]) await page.goto(seeds[0].url);
    for (const [i, { url, sessionStorage: entries }] of seeds.entries()) {
      // Replacing the address leaves no trace of these steps in the history.
      await page.evaluate(([stored, next]) => {
        for (const [k, v] of Object.entries(stored)) sessionStorage.setItem(k, v);
        location.replace(next);
      }, [entries, seeds[i + 1]?.url ?? experience.startUrl] as const);
      await page.waitForURL((u) => u.href !== url);
    }
  }
  if (seeds.length === 0) await page.goto(experience.startUrl);
  return { page, context, traffic, boundaries, browserVersion: version, close };
}

function isDocumentNavigation(request: Request): boolean {
  if (!request.isNavigationRequest()) return false;
  try {
    return request.frame().parentFrame() === null;
  } catch {
    // The first request of a new tab arrives before its frame exists. A frame inside a page always has one.
    return true;
  }
}

/** Resolves once the page has made no request for a while. The original frontend loads its sections in waves. */
export async function settled(session: Pick<Session, "page" | "traffic">, quiet = 700, limit = 20_000): Promise<void> {
  const deadline = Date.now() + limit;
  let count = -1;
  while (count !== session.traffic.length) {
    if (Date.now() > deadline) throw new Error(`The page still made requests after ${limit} ms`);
    count = session.traffic.length;
    await session.page.waitForTimeout(quiet);
  }
}
