import { hasCapture, type Experience, type Session } from "@ba-lab/local-runtime";
import { publicExperience } from "@ba-lab/public-experience";
import { signedInExperience } from "@ba-lab/signed-in-experience";
import { test } from "@playwright/test";
import { record } from "../smoke/observations.ts";
import { declineCookies } from "../smoke/support.ts";
import { cvPage, dialogs, fade, openEditor } from "./cv.ts";
import { begin, brief, Hand, overflow, picture, settings } from "./probe.ts";

const pages: Record<string, { x: Experience; fixture: string; stops: number; cookies: boolean }> = {
  public: { x: publicExperience, fixture: "public-default", stops: 40, cookies: true },
  profile: { x: signedInExperience, fixture: "profile-populated", stops: 45, cookies: false },
  cv: { x: cvPage, fixture: "profile-long-content", stops: 24, cookies: true },
};
const file = (page: string, setting: string) => `${page}-${setting}`;

for (const [key, setting] of Object.entries(settings))
  for (const [name, { x, fixture, stops, cookies }] of Object.entries(pages))
    test(`presentation: ${name}, ${key}`, async ({}, info) => {
      test.skip(!hasCapture(x), "missing-input");
      const session = await begin(x, fixture, setting);
      const { page } = session;
      const atCookies = cookies ? { overflow: await overflow(page), dialog: await page.getByRole("dialog", { name: "Cookie-Einstellungen" }).evaluate((d) => { const r = d.getBoundingClientRect(); return { height: Math.round(r.height), scrolls: d.scrollHeight > d.clientHeight }; }) } : null;
      if (cookies) { await picture(page, info, file(`${name}-cookies`, key)); await declineCookies(session); }
      const width = await overflow(page);
      await picture(page, info, file(name, key), true);
      const hand = await Hand.on(session);
      const seen = await hand.walk("Tab", stops);
      record(info, {
        setting: setting.name, atCookies, width, stops: seen.length,
        hiddenOrCovered: seen.filter((s) => !s.covered.startsWith("0/")).map((s) => `${brief(s)}: ${s.covered}, box ${s.box.join(",")}`),
        noIndicator: seen.filter((s) => s.indicator.startsWith("none")).map((s) => `${brief(s)} ${s.element}`),
      });
      await session.close();
    });

const dialogBox = (s: Session) => dialogs(s).evaluate((d) => { const c = d.querySelector(".modal-content")!.getBoundingClientRect(); return { width: Math.round(c.width), height: Math.round(c.height), left: Math.round(c.left), scrolls: d.scrollHeight > d.clientHeight, window: `${innerWidth}x${innerHeight}` }; });
for (const [key, setting] of Object.entries(settings))
  test(`presentation: editor, ${key}`, async ({}, info) => {
    test.skip(!hasCapture(cvPage), "missing-input");
    const session = await begin(cvPage, "profile-empty", setting);
    await declineCookies(session);
    const hand = await Hand.on(session);
    const { opener, first } = await openEditor(hand);
    const box = await dialogBox(session);
    const width = await overflow(session.page);
    await picture(session.page, info, file("editor", key));
    const round = await hand.walk("Tab", 13);
    // Escape in a late field: does the view stay where the person was working?
    await hand.reach((s) => s.element.endsWith("bis-jahr-input"));
    const late = await hand.steady();
    const lateInView = () => session.page.locator("#Berufspraxis-bis-jahr-input").evaluate((e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), inView: r.top >= 0 && r.bottom <= innerHeight }; });
    const beforeEscape = await lateInView();
    await hand.press("Escape", fade);
    const escape = { field: brief(late), beforeEscape, focus: brief(await hand.see()), afterEscape: await lateInView() };
    await picture(session.page, info, file("editor-escape", key));
    await hand.reach((s) => s.element === "button#erfassen-modal-ok");
    const after = await hand.press("Enter", fade);
    await picture(session.page, info, file("editor-error", key));
    const message = await session.page.locator("#erfassen-modal [role=alert]").first().evaluate((e) => { const r = e.getBoundingClientRect(); return { text: e.textContent?.trim(), top: Math.round(r.top), bottom: Math.round(r.bottom), window: innerHeight }; });
    record(info, { setting: setting.name, escape, opener: brief(opener), first: { stop: brief(first), covered: first.covered, box: first.box }, dialog: box, width, hiddenOrCovered: round.filter((s) => !s.covered.startsWith("0/")).map((s) => `${brief(s)}: ${s.covered}, box ${s.box.join(",")}`), afterSaving: { stop: brief(after), covered: after.covered, box: after.box }, message });
    await session.close();
  });

/** Page width against window width, with the position of two controls. */
for (const fixture of ["profile-populated", "profile-long-content"])
  test(`presentation: cv page width, ${fixture}`, async ({}, info) => {
    test.skip(!hasCapture(cvPage), "missing-input");
    const session = await begin(cvPage, fixture);
    await declineCookies(session);
    const { page } = session;
    const found: Record<string, unknown> = {};
    for (const width of [320, 340, 360, 375, 390, 412, 430, 480, 576, 640, 767, 768]) {
      await page.setViewportSize({ width, height: 861 });
      await page.waitForTimeout(150);
      found[width] = await page.evaluate(() => {
        const box = (e: Element | null) => { const r = e?.getBoundingClientRect(); return r && r.width ? { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top + scrollY), bottom: Math.round(r.bottom + scrollY) } : null; };
        return { wider: document.documentElement.scrollWidth - document.documentElement.clientWidth, more: box(document.querySelector("#lebenslaufeintrag-Berufspraxis-collapsebutton")), add: box(document.querySelector("#lebenslaufeintrag-Berufspraxis-hinzufuegen")) };
      });
    }
    await page.setViewportSize({ width: 320, height: 861 });
    const more = page.locator("#lebenslaufeintrag-Berufspraxis-collapsebutton");
    if (await more.count()) { await more.evaluate((e) => window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 400)); await page.waitForTimeout(400); await picture(page, info, "cv-narrow-more"); }
    record(info, found);
    await session.close();
  });

test("presentation: cv page, show more at real zoom", async ({}, info) => {
  test.skip(!hasCapture(cvPage), "missing-input");
  const session = await begin(cvPage, "profile-long-content", settings.zoom400);
  await declineCookies(session);
  const { page } = session;
  const hand = await Hand.on(session);
  await hand.reach((s) => s.element.endsWith("Berufspraxis-collapsebutton"));
  const stop = await hand.steady();
  await picture(page, info, "cv-zoom400-more");
  record(info, { stop: brief(stop), box: stop.box, covered: stop.covered, scrolledSideways: await page.evaluate(() => Math.round(scrollX)), width: await overflow(page) });
  await session.close();
});
