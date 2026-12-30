import { hasCapture, settled } from "@ba-lab/local-runtime";
import { signedInExperience as experience } from "@ba-lab/signed-in-experience";
import { test } from "@playwright/test";
import { record } from "../smoke/observations.ts";
import { begin, brief, bypass, Hand, picture, skipTarget, type Stop } from "./probe.ts";

test.skip(!hasCapture(experience), "missing-input: no reviewed A01 capture on this machine");

const link = "Abschlüsse und Berufserfahrung erfassen";
const isSort = (s: Stop) => s.role === "button" && s.name === "Sektionen anordnen";
/** The page checks once per second which sections are visible. */
const sectionCheck = 1100;

for (const fixture of ["profile-populated", "profile-empty", "profile-incomplete"])
  test(`profile: the way to the CV link, ${fixture}`, async ({}, info) => {
    const session = await begin(experience, fixture);
    await session.page.waitForTimeout(sectionCheck);
    const hand = await Hand.on(session);
    const start = await hand.see();
    const { stops, reached } = await hand.until((s) => s.name === link);
    const place = await session.page.getByRole("link", { name: link }).evaluate((e) => ({ top: Math.round(e.getBoundingClientRect().top + scrollY), pageHeight: document.documentElement.scrollHeight, window: innerHeight }));
    const ways = await bypass(session.page);
    record(info, { start: brief(start), presses: reached ? stops.length : null, stops: stops.map(brief), nameAndText: stops.map((s) => [s.name, s.text]), place, ways, headingsBefore: ways.headings.findIndex((h) => /Kompetenzen und Wunschstelle|Kontakt$/.test(h)), sortButtons: stops.filter(isSort).length });
    if (fixture === "profile-populated") await picture(session.page, info, "profile-populated", true);
    await session.close();
  });

test("profile: first stops, last stops and the link past repeated content", async ({}, info) => {
  const session = await begin(experience, "profile-populated");
  const { page } = session;
  const hand = await Hand.on(session);
  const first = [];
  for (let i = 0; i < 3; i++) first.push(brief(await hand.press("Tab")));
  // The way round the end of the page needs a fresh start of the order.
  await page.reload();
  await settled(session);
  const back = await Hand.on(session);
  const last = await back.walk("Shift+Tab", 4);
  // Using the link from there, and where the next stop is.
  const again = await (async () => { await page.reload(); await settled(session); const h = await Hand.on(session); await h.press("Shift+Tab"); const used = await h.press("Enter", 500); return { target: await skipTarget(page), address: page.url().replace(/^.*\//, ""), used: brief(used), next: brief(await h.press("Tab")), then: (await h.walk("Tab", 9)).map(brief), effort: h.count() }; })();
  const skip = await page.evaluate(() => {
    const all: unknown[] = [];
    const visit = (root: Document | ShadowRoot) => { for (const e of root.querySelectorAll("*")) { if (e.shadowRoot) visit(e.shadowRoot); if (e.localName === "a" && /spring|sprung/i.test((e.textContent ?? "") + (e.closest("nav")?.getAttribute("aria-label") ?? ""))) all.push({ text: e.textContent?.trim(), href: e.getAttribute("href"), targetExists: !!document.getElementById((e.getAttribute("href") ?? "").replace(/^.*#/, "")), tabindex: e.getAttribute("tabindex"), parentOfNav: e.closest("nav")?.parentElement?.localName, siblingsAfter: (() => { let n = 0; for (let s = e.closest("nav")?.nextElementSibling; s; s = s.nextElementSibling) n++; return n; })(), siblingsBefore: (() => { let n = 0; for (let s = e.closest("nav")?.previousElementSibling; s; s = s.previousElementSibling) n++; return n; })() }); } };
    visit(document);
    return all;
  });
  record(info, { first, again, last: last.map((s) => `${brief(s)} box ${s.box.join(",")} inView ${s.inView}`), skip });
  await session.close();
});

test("profile: sorting dialog by keyboard", async ({}, info) => {
  const session = await begin(experience, "profile-populated");
  await session.page.waitForTimeout(sectionCheck);
  const hand = await Hand.on(session);
  const dialog = session.page.getByRole("dialog").filter({ visible: true });
  const opener = (await hand.reach(isSort)).reached;
  const opened = await hand.press("Enter", 600);
  await picture(session.page, info, "profile-sorting");
  const stops = [];
  for (let i = 0; i < 9; i++) stops.push(await hand.press("Tab"));
  const exits: Record<string, unknown> = {};
  const escaped = await hand.press("Escape", 600);
  exits["escape"] = { open: await dialog.count(), focus: brief(escaped), sameElement: escaped.id === opener.id };
  for (const name of ["Abbrechen", "Schließen"]) {
    await hand.press("Enter", 600);
    await hand.reach((s) => s.name === name, "Tab", 12);
    const after = await hand.press("Enter", 600);
    exits[name] = { open: await dialog.count(), focus: brief(after), sameElement: after.id === opener.id };
  }
  record(info, { opener: brief(opener), opened: brief(opened), stops: stops.map(brief), outsideDialog: stops.filter((s) => !s.within.some((w) => w.startsWith("dialog"))).map(brief), exits });
  await session.close();
});

// How soon after the page is ready the dialog is opened, and which sections it then lists.
for (const delay of [0, 250, 500, 1000, 1500])
  test(`profile: sorting dialog opened ${delay} ms after the page is ready`, async ({}, info) => {
    test.setTimeout(180_000);
    const lists: string[] = [];
    // Two repeats of ten give twenty openings for each delay.
    for (let i = 0; i < 10; i++) {
      const session = await begin(experience, "profile-populated");
      const { page } = session;
      // Setup: a click stands for any fast way to the button.
      await page.waitForTimeout(delay);
      await page.locator("#btnPersonalisierungkontakt").click();
      const dialog = page.getByRole("dialog").filter({ visible: true });
      await dialog.waitFor();
      await page.waitForTimeout(500); // the list is drawn while the dialog fades in
      lists.push((await dialog.getByRole("listitem").allInnerTexts()).map((t) => t.replace(/Anordnen|\s+/g, " ").trim()).join(" | "));
      await session.close();
    }
    const counts = Object.fromEntries([...new Set(lists)].sort().map((l) => [l, lists.filter((x) => x === l).length]));
    record(info, { openings: lists.length, counts, limitation: "The clock starts after 700 ms without requests, not when the page is first usable" });
  });
