import type { Capture } from "@ba-lab/capture";
import { type Fixture, publicFixtures } from "@ba-lab/fixtures";
import { captureOf, compareOutlines, type Experience, hasCapture, openPort, openSession, type Origin, outlineOfPage, serveOrigin, settled } from "@ba-lab/local-runtime";
import { publicExperience } from "@ba-lab/public-experience";
import { signedInExperience } from "@ba-lab/signed-in-experience";
import { chromium, expect, type Page, test } from "@playwright/test";
import { sampleCapture, sampleExperience, signedInSample } from "../smoke/sample.ts";

/** A browser as Mesh starts it. It knows the address, the proxy and its key, and nothing else about the lab. */
async function visit(origin: Pick<Origin, "url" | "proxy">, { locale, timezone, viewport }: Experience["browser"], work: (page: Page) => Promise<void>): Promise<void> {
  const browser = await chromium.launch({ proxy: { server: origin.proxy.server }, args: [`--ignore-certificate-errors-spki-list=${origin.proxy.publicKey}`] });
  try {
    const context = await browser.newContext({ locale, timezoneId: timezone, viewport });
    const page = await context.newPage();
    await page.goto(origin.url);
    await work(page);
  } finally {
    await browser.close();
  }
}

async function serving(experience: Pick<Experience, "startUrl">, capture: Capture, create: () => Fixture, work: (origin: Origin) => Promise<void>): Promise<void> {
  const origin = await serveOrigin(experience, capture, create, openPort());
  try {
    await work(origin);
  } finally {
    await origin.close();
  }
}
const servingSample = (create: () => Fixture, work: (origin: Origin) => Promise<void>) => serving(sampleExperience, sampleCapture, create, work);
const answered = (page: Page) => expect(page.locator("#who")).toHaveText("Sample Person");
const state = (page: Page) =>
  page.evaluate(() => ({ session: { ...sessionStorage }, local: { ...localStorage }, cookies: document.cookie, depth: history.length, referrer: document.referrer, address: location.href }));

test("origin: a signed-in page works at its own address, with files and data of other origins", async () => {
  await servingSample(signedInSample, (origin) =>
    visit(origin, sampleExperience.browser, async (page) => {
      await answered(page);
      expect(await page.evaluate(async (url) => ((await import(url)) as { loaded: boolean }).loaded, "https://static.sample.invalid/extra.js")).toBe(true);
      await page.getByRole("button", { name: "Question" }).press("Enter");
      await expect(page.locator("#answer")).toBeVisible();
      expect(origin.traffic.map((t) => `${t.outcome} ${t.url}`)).toEqual([
        "asset https://sample.invalid/", "asset https://sample.invalid/app.js", "api https://api.sample.invalid/person/42", "asset https://static.sample.invalid/extra.js",
      ]);
    }));
});

test("origin: every session starts from the fixture again, as in the lab's own browser", async () => {
  const lab = await openSession(sampleExperience, sampleCapture, signedInSample(), { headless: true });
  await answered(lab.page);
  const { referrer: _, ...expected } = await state(lab.page);
  await lab.close();
  await servingSample(signedInSample, async (origin) => {
    for (let i = 0; i < 2; i++)
      await visit(origin, sampleExperience.browser, async (page) => {
        await answered(page);
        expect(await state(page)).toEqual({ ...expected, referrer: "" });
        await page.evaluate(() => { sessionStorage.setItem("session", "changed"); localStorage.setItem("left", "over"); document.cookie = "sid=changed"; });
      });
  });
  await servingSample(publicFixtures["public-default"]!, (origin) =>
    visit(origin, sampleExperience.browser, async (page) => {
      await expect(page.getByRole("heading")).toHaveText("Harness sample");
      expect(await state(page)).toEqual({ ...expected, session: {}, cookies: "", referrer: "" });
    }));
});

test("origin: what one session saves is there after a reload, and gone in the next session", async () => {
  const names = (): Fixture => {
    let name = "Sample Person";
    return { ...signedInSample(), routes: [
      { method: "GET", url: "https://api.sample.invalid/person/{id}", answer: () => ({ status: 200, body: { name } }) },
      { method: "PUT", url: "https://api.sample.invalid/person/{id}", answer: ({ body }) => { name = (JSON.parse(body!) as { name: string }).name; return { status: 204 }; } },
    ] };
  };
  await servingSample(names, async (origin) => {
    for (let i = 0; i < 2; i++)
      await visit(origin, sampleExperience.browser, async (page) => {
        await answered(page);
        // A browser asks before it sends this to another origin.
        expect(await page.evaluate(async () => (await fetch("https://api.sample.invalid/person/42", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Changed" }) })).status)).toBe(204);
        await page.reload();
        await expect(page.locator("#who")).toHaveText("Changed");
      });
  });
});

test("origin: a link that leaves the capture is recorded and the page stays", async () => {
  await servingSample(signedInSample, (origin) =>
    visit(origin, sampleExperience.browser, async (page) => {
      await answered(page);
      const boundaries = () => expect.poll(() => origin.traffic.filter((t) => t.outcome === "boundary").map((t) => t.url));
      await page.getByRole("link", { name: "Continue" }).press("Enter");
      await boundaries().toEqual(["https://sample.invalid/next?from"]);
      await page.evaluate(() => { location.href = "http://outside.invalid/plain"; });
      await boundaries().toEqual(["https://sample.invalid/next?from", "http://outside.invalid/plain"]);
      await page.getByRole("link", { name: "New tab outside" }).press("Enter");
      await boundaries().toEqual(["https://sample.invalid/next?from", "http://outside.invalid/plain", "https://sample.invalid/other"]);
      expect(page.url()).toBe(sampleExperience.startUrl);
      await answered(page);
      // Mesh reads the page like this. It never returns while the browser still waits for the new document.
      expect(await page.locator("html").ariaSnapshot({ timeout: 2000 })).toContain("Harness sample");
    }));
});

test("origin: writes and every other way out end at the local boundary", async () => {
  await servingSample(signedInSample, (origin) =>
    visit(origin, sampleExperience.browser, async (page) => {
      await answered(page);
      const results = await page.evaluate(async () => {
        const outcome = (p: Promise<unknown>) => p.then(() => "reached", () => "refused");
        const image = new Image();
        const closed = (url: string) => new Promise((ok, no) => { const s = new WebSocket(url); s.onopen = ok; s.onclose = s.onerror = no; });
        navigator.sendBeacon("https://outside.invalid/beacon", "x");
        return {
          write: await outcome(fetch("https://api.sample.invalid/person/42", { method: "POST", body: "{}" })),
          foreign: await outcome(fetch("https://outside.invalid/x", { mode: "no-cors" })),
          loopback: await outcome(fetch("http://127.0.0.1:80/", { mode: "no-cors" })),
          image: await outcome(new Promise((ok, no) => { image.onload = ok; image.onerror = no; image.src = "https://outside.invalid/i.png"; })),
          websocket: await outcome(closed("wss://outside.invalid/socket")),
          serviceWorker: await outcome(navigator.serviceWorker.register("/app.js")),
        };
      });
      expect(new Set(Object.values(results))).toEqual(new Set(["refused"]));
      const open = new Set(origin.traffic.filter((t) => t.outcome !== "asset" && t.outcome !== "api").map((t) => `${t.outcome} ${t.method} ${t.url}`));
      expect([...open].sort()).toEqual([
        "no-local-answer GET http://127.0.0.1/",
        "no-local-answer GET https://outside.invalid/i.png", "no-local-answer GET https://outside.invalid/x", "no-local-answer GET https://sample.invalid/app.js",
        "no-local-answer POST https://api.sample.invalid/person/42", "no-local-answer POST https://outside.invalid/beacon", "websocket GET wss://outside.invalid/socket",
      ]);
    }));
});

test("origin: a browser that is not told the key refuses the page", async () => {
  await servingSample(signedInSample, async (origin) => {
    const other = { ...origin, proxy: { ...origin.proxy, publicKey: `${"A".repeat(43)}=` } };
    await expect(visit(other, sampleExperience.browser, async () => undefined)).rejects.toThrow(/ERR_CERT/);
    expect(origin.traffic).toEqual([]);
  });
});

const cv = "https://www.arbeitsagentur.de/arbeitslos-melden/pd/lebenslauf?ursprung=profil";
const pages: readonly (readonly [string, Experience])[] = [["p01: the guidance page", publicExperience], ["a01: the profile page", signedInExperience], ["a01: the CV page", { ...signedInExperience, startUrl: cv }]];
for (const [title, experience] of pages)
  test(`${title} has the same structure as in the lab's own browser`, async () => {
    test.skip(!hasCapture(experience) || !captureOf(experience).manifest.assets.some((a) => experience.startUrl.startsWith(a.url)), "missing-input: no reviewed capture on this machine");
    const capture = captureOf(experience);
    const create = experience.fixtures[experience.defaultFixture]!;
    const lab = await openSession(experience, capture, create(), { headless: true });
    await settled(lab);
    const reference = { address: lab.page.url(), outline: await outlineOfPage(lab.page) };
    await lab.close();
    await serving(experience, capture, create, (origin) =>
      visit(origin, experience.browser, async (page) => {
        await settled({ page, traffic: origin.traffic });
        expect(page.url()).toBe(reference.address);
        expect(compareOutlines(reference.outline, await outlineOfPage(page))).toEqual({ same: reference.outline.length, onlyReference: [], onlyLocal: [], order: "same" });
      }));
  });
