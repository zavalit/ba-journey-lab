import { publicFixtures } from "@ba-lab/fixtures";
import { observeFocus, openSession, settled } from "@ba-lab/local-runtime";
import { expect, test } from "@playwright/test";
import { record } from "./observations.ts";
import { sampleCapture, sampleExperience, signedInSample } from "./sample.ts";

const open = (fixture = signedInSample()) => openSession(sampleExperience, sampleCapture, fixture, { headless: true });

test("harness: page, API answer, disclosure and shadow focus work", async ({}, info) => {
  const session = await open();
  const { page } = session;
  await expect(page.locator("#who")).toHaveText("Sample Person");
  const seen = [];
  for (const key of ["Tab", "Enter", "Enter", "Tab", "Tab"]) {
    await page.keyboard.press(key);
    seen.push({ key, focus: await observeFocus(page), answer: await page.locator("#answer").isVisible() });
  }
  expect(seen.map((s) => [s.focus.name, s.focus.states["expanded"] ?? null, s.answer])).toEqual([
    ["Question", false, false], ["Question", true, true], ["Question", false, false], ["Inside shadow", null, false], ["Continue", null, false],
  ]);
  record(info, seen);
  await session.close();
});

test("harness: a link that leaves the capture is reported and the page stays", async () => {
  const session = await open();
  await session.page.getByRole("link", { name: "Continue" }).press("Enter");
  await expect.poll(() => session.boundaries).toEqual(["https://sample.invalid/next?from=sample"]);
  expect(session.page.url()).toBe("https://sample.invalid/");
  await session.close();
});

test("harness: links that open a new tab end at the same boundary", async () => {
  const session = await open();
  const follow = (name: string) => session.page.getByRole("link", { name }).press("Enter");
  // A tab whose first request is stopped stays blank, and Playwright does not announce it. The record is what counts.
  await follow("New tab outside");
  await expect.poll(() => session.boundaries).toEqual(["https://sample.invalid/other"]);
  const [inside] = await Promise.all([session.context.waitForEvent("page", (p) => p.url() === sampleExperience.startUrl), follow("New tab inside")]);
  await expect(inside.getByRole("heading")).toHaveText("Harness sample");
  expect(session.boundaries).toHaveLength(1);
  await session.close();
});

test("harness: closing while the page still loads is not an error", async () => {
  for (let i = 0; i < 3; i++) await (await open()).close();
  const session = await open();
  await session.page.evaluate(() => { for (let i = 0; i < 40; i++) void fetch(`https://api.sample.invalid/person/${i}`).catch(() => undefined); });
  await session.page.close();
  await session.close();
});

test("harness: writes and every other way out end at the local boundary", async () => {
  const session = await open();
  const results = await session.page.evaluate(async () => {
    const outcome = (p: Promise<unknown>) => p.then(() => "reached", () => "refused");
    const image = new Image();
    const socket = new WebSocket("wss://outside.invalid/socket");
    const closed = new Promise((_, reject) => (socket.onclose = socket.onerror = reject));
    navigator.sendBeacon("https://outside.invalid/beacon", "x");
    return {
      write: await outcome(fetch("https://api.sample.invalid/person/42", { method: "POST", body: "{}" })),
      foreign: await outcome(fetch("https://outside.invalid/x", { mode: "no-cors" })),
      loopback: await outcome(fetch("http://127.0.0.1:80/", { mode: "no-cors" })),
      image: await outcome(new Promise((ok, no) => { image.onload = ok; image.onerror = no; image.src = "https://outside.invalid/i.png"; })),
      websocket: await outcome(closed),
      serviceWorker: await outcome(navigator.serviceWorker.register("/app.js")),
    };
  });
  // Playwright's service worker block lets the registration call resolve without installing anything.
  const { serviceWorker: _, ...ways } = results;
  expect(new Set(Object.values(ways))).toEqual(new Set(["refused"]));
  expect(session.context.serviceWorkers()).toEqual([]);
  await settled(session);
  expect(session.traffic.filter((t) => t.outcome === "no-local-answer").map((t) => `${t.method} ${t.url}`).sort()).toEqual([
    "GET http://127.0.0.1/", "GET https://outside.invalid/i.png", "GET https://outside.invalid/x", "POST https://api.sample.invalid/person/{id}".replace("{id}", "42"), "POST https://outside.invalid/beacon",
  ]);
  await session.close();
});

test("harness: a new session starts from the fixture again, and a public one holds nothing", async () => {
  const state = (s: Awaited<ReturnType<typeof open>>) => s.page.evaluate(() => ({ session: { ...sessionStorage }, local: { ...localStorage }, cookies: document.cookie }));
  const first = await open();
  const initial = await state(first);
  expect(initial).toEqual({ session: { session: "fictional" }, local: {}, cookies: "sid=fictional" });
  await first.page.evaluate(() => { sessionStorage.setItem("session", "changed"); localStorage.setItem("left", "over"); document.cookie = "sid=changed"; });
  await first.close();
  const second = await open();
  expect(await state(second)).toEqual(initial);
  await second.close();
  const visitor = await open(publicFixtures["public-default"]!());
  expect(await state(visitor)).toEqual({ session: {}, local: {}, cookies: "" });
  // Preparing the signed-in state leaves no extra entry behind the Back button.
  const depth = (s: typeof visitor) => s.page.evaluate(() => history.length);
  const third = await open();
  expect(await depth(third)).toBe(await depth(visitor));
  await third.close();
  await visitor.close();
});
