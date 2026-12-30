import { test } from "@playwright/test";
import { settled } from "@ba-lab/local-runtime";
import { record } from "../smoke/observations.ts";
import { cvPage, dialogs, fade, isAdd, missing, openCv, openEditor } from "./cv.ts";
import { begin, brief, bypass, Hand, listen, picture, precondition } from "./probe.ts";

test.skip(missing, "missing-input: no reviewed capture of the CV page on this machine");

const isDecline = (s: { name: string }) => s.name.startsWith("Alle Cookies ablehnen");

test("cv page: from the first load to the button that adds an entry", async ({}, info) => {
  const session = await begin(cvPage, "profile-populated");
  const hand = await Hand.on(session);
  const start = await hand.see();
  const cookies = await hand.reach(isDecline);
  const afterCookies = await hand.press("Enter", fade);
  const cookieEffort = hand.count();
  const path = await hand.reach(isAdd);
  const effort = hand.count();
  const ways = await bypass(session.page);
  await picture(session.page, info, "cv-populated", true);
  // A returning visitor: the page keeps the answer about cookies.
  await session.page.reload();
  await settled(session);
  const again = await Hand.on(session);
  const returning = { dialogs: await dialogs(session).count(), start: brief(await again.see()), stops: (await again.reach(isAdd)).stops.length };
  record(info, { start: brief(start), cookieStops: cookies.stops.map(brief), cookieEffort, afterCookies: brief(afterCookies), path: path.stops.map(brief), effort, returning, ways });
  await session.close();
});

test("cv page: show more entries", async ({}, info) => {
  const { session, hand } = await openCv("profile-long-content");
  const rows = () => session.page.getByRole("table", { name: "Berufliche Tätigkeiten" }).getByRole("row").count();
  const before = await rows();
  const more = await hand.reach((s) => /anzeigen$/.test(s.name) && s.states["expanded"] !== undefined && /Berufliche/.test(s.name));
  const heard = await listen(session.page);
  const opened = await hand.press("Enter", fade);
  const after = await rows();
  await picture(session.page, info, "cv-long-expanded", true);
  const next = brief(await hand.press("Tab"));
  await hand.press("Shift+Tab");
  const up = [];
  for (let i = 0; i < 3; i++) up.push(brief(await hand.press("Shift+Tab")));
  record(info, { before, control: { stop: brief(more.reached), name: more.reached.name, text: more.reached.text, states: more.reached.states, presses: more.stops.length }, opened: { stop: brief(opened), states: opened.states, same: opened.id === more.reached.id }, after, heard: await heard(), next, up });
  await session.close();
});

test("cv page: names of all dialogs that add an entry", async ({}, info) => {
  const { session, hand } = await openCv("profile-empty");
  const found = [];
  for (let i = 0; i < 4; i++) {
    const add = await hand.reach((s) => s.name.startsWith("Eintrag hinzufügen"));
    const first = await hand.press("Enter", fade + 400);
    const dialog = dialogs(session);
    found.push({ button: add.reached.name, buttonText: add.reached.text, dialogName: (await hand.look(dialog)).name, title: (await dialog.getByRole("heading").first().innerText()).trim(), firstFocus: brief(first) });
    await hand.reach((s) => s.name === "Abbrechen", "Shift+Tab", 20);
    await hand.press("Enter", fade);
  }
  record(info, found);
  await session.close();
});

test("cv page: a draft beside submitted entries", async ({}, info) => {
  const { session, hand } = await openCv("profile-populated");
  await openEditor(hand);
  await hand.type("Buchh", 1100);
  await hand.press("ArrowDown");
  await hand.press("Enter", 200);
  await hand.reach((s) => s.element.endsWith("von-monat-select"));
  await hand.type("Mai", 100);
  await hand.reach((s) => s.element.endsWith("von-jahr-input"));
  await hand.type("2024", 100);
  await hand.reach((s) => s.element === "button#erfassen-modal-ok");
  await hand.press("Enter", fade + 600);
  precondition(await dialogs(session).count() === 0, "the draft is saved and the editor closed");
  const table = session.page.getByRole("table", { name: "Berufliche Tätigkeiten" });
  const visible = await table.evaluate((t) => [...t.querySelectorAll("tr")].map((r) => ({
    look: { background: getComputedStyle(r).backgroundColor, class: r.className, border: getComputedStyle(r).borderLeft },
    cells: [...r.querySelectorAll("th,td")].map((c) => {
      const texts: string[] = [], onlyExposed: string[] = [];
      const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const text = n.textContent!.replace(/\s+/g, " ").trim();
        if (!text || text === "\u200b") continue;
        const p = n.parentElement!;
        let clipped = false;
        for (let e: Element | null = p; e && e !== t.parentElement; e = e.parentElement) { const s = getComputedStyle(e), b = e.getBoundingClientRect(); if (s.position === "absolute" && (b.width <= 1 || b.height <= 1) && s.overflow !== "visible") clipped = true; }
        (p.checkVisibility() && !clipped ? texts : onlyExposed).push(text);
      }
      return { visible: texts, onlyExposed };
    }),
  })));
  await picture(session.page, info, "cv-draft-beside-submitted", true);
  const words = await session.page.locator("main").innerText();
  // Leaving the page with an entry that has not been submitted.
  const asked: string[] = [];
  session.page.on("dialog", (d) => { asked.push(d.type()); void d.accept(); });
  const address = session.page.url();
  await hand.reach((s) => s.name === "Zurück");
  await hand.press("Enter", fade + 900);
  await settled(session);
  const leaving = { from: address, to: session.page.url(), dialogs: session.page.url() === address ? await dialogs(session).count() : 0, browserAsked: asked, boundaries: session.boundaries };
  record(info, { leaving, rows: visible, pageMentions: { notSubmitted: (words.match(/noch nicht übermittelt/g) ?? []).length, submitted: (words.match(/übermittelt/g) ?? []).length, draftOrIntermediate: /Entwurf|zwischengespeichert/i.test(words) }, introduction: words.match(/Hallo [\s\S]*?\n\n/)?.[0] ?? null });
  await session.close();
});
