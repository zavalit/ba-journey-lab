import type { Capture } from "@ba-lab/capture";
import type { Fixture } from "@ba-lab/fixtures";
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

/** Starts a disposable browser on an original address, with every request answered from the capture or the fixture. */
export async function openSession(
  experience: Pick<Experience, "startUrl" | "browser">,
  capture: Capture,
  fixture: Fixture,
  options: Readonly<{ headless: boolean }>,
): Promise<Session> {
  await assertIsolated();
  const traffic: Traffic[] = [];
  const boundaries: string[] = [];
  // A second barrier behind the sandbox: names do not resolve, and nothing is fetched on the browser's own account.
  const browser = await chromium.launch({
    headless: options.headless,
    args: ["--host-resolver-rules=MAP * ~NOTFOUND", "--dns-prefetch-disable", "--disable-background-networking", "--no-pings"],
  });
  const { locale, timezone, viewport } = experience.browser;
  const context = await browser.newContext({ locale, timezoneId: timezone, viewport, serviceWorkers: "block", acceptDownloads: false });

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
  return { page, context, traffic, boundaries, browserVersion: browser.version(), close: () => browser.close() };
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
