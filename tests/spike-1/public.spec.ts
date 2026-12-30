import { hasCapture, settled, type Session } from "@ba-lab/local-runtime";
import { publicExperience as experience } from "@ba-lab/public-experience";
import { test } from "@playwright/test";
import { record } from "../smoke/observations.ts";
import { declineCookies } from "../smoke/support.ts";
import { begin, brief, bypass, Hand, picture, skipTarget, type Stop } from "./probe.ts";

test.skip(!hasCapture(experience), "missing-input: no reviewed P01 capture on this machine");

const isQuestion = (s: Stop) => s.role === "button" && s.name.startsWith("Kann ich mich arbeitsuchend und arbeitslos melden, wenn ich den Freischaltcode");
const isDecline = (s: Stop) => s.name.startsWith("Alle Cookies ablehnen");
const isEntry = (s: Stop) => s.role === "link" && s.name.trim() === "Arbeitsuchend melden";
const panel = 600;

async function returning(): Promise<{ session: Session; hand: Hand }> {
  const session = await begin(experience, "public-default");
  await declineCookies(session); // setup
  await session.page.reload();
  await settled(session);
  return { session, hand: await Hand.on(session) };
}

test("public: cookie dialog by keyboard", async ({}, info) => {
  const session = await begin(experience, "public-default");
  const { page } = session;
  const hand = await Hand.on(session);
  await picture(page, info, "public-cookies");
  const start = await hand.see();
  const round = await hand.until((s) => s.id === start.id, "Tab", 25);
  const back = await hand.press("Shift+Tab");
  const dialog = page.getByRole("dialog", { name: "Cookie-Einstellungen" });
  const escaped = await hand.press("Escape", panel);
  const afterEscape = { open: await dialog.count(), focus: brief(escaped) };
  await page.reload();
  await settled(session);
  const second = await Hand.on(session);
  const askedAgain = await dialog.count();
  const way = askedAgain ? await second.until(isDecline) : null;
  if (way) await second.press("Enter", panel);
  record(info, { start: brief(start), round: round.stops.map(brief), completeRound: !!round.reached, back: brief(back), afterEscape, askedAgainAfterEscape: askedAgain, toDecline: way?.stops.length, afterDecline: brief(await second.see()), nextStop: brief(await second.press("Tab")) });
  await session.close();
});

test("public: ways to the question", async ({}, info) => {
  const { session, hand } = await returning();
  const { page } = session;
  const cookieDialogs = await page.getByRole("dialog", { name: "Cookie-Einstellungen" }).count();
  const start = brief(await hand.see());
  const plain = await hand.reach(isQuestion);
  const place = await page.getByRole("button", { name: /^Kann ich mich arbeitsuchend und arbeitslos/ }).evaluate((e) => ({ top: Math.round(e.getBoundingClientRect().top + scrollY), pageHeight: document.documentElement.scrollHeight, window: innerHeight }));
  const ways = await bypass(page);
  await page.goto(experience.startUrl);
  await settled(session);
  const skipping = await Hand.on(session);
  await skipping.press("Tab");
  const skipped = await skipping.press("Enter", 400);
  const target = await skipTarget(page);
  const viaSkip = await skipping.reach(isQuestion);
  const skipEffort = skipping.count();
  await page.goto(experience.startUrl);
  await settled(session);
  const jumping = await Hand.on(session);
  const contents = await jumping.reach((s) => s.role === "link" && s.name.startsWith("Fragen und Antworten zu Ihrem Zugang"));
  const jumped = await jumping.press("Enter", 900);
  const viaContents = await jumping.reach(isQuestion);
  record(info, { cookieDialogs, start, plain: { presses: plain.stops.length, stops: plain.stops.map(brief) }, place, ways, skipLink: { target, afterActivation: brief(skipped), next: viaSkip.stops.map(brief), effort: skipEffort }, contents: { presses: contents.stops.length, afterActivation: brief(jumped), next: viaContents.stops.map(brief), effort: jumping.count() } });
  await picture(page, info, "public-question");
  await session.close();
});

for (const key of ["Enter", "Space"])
  test(`public: question opened and closed with ${key}`, async ({}, info) => {
    const { session, hand } = await returning();
    const { page } = session;
    const question = (await hand.reach(isQuestion)).reached;
    const relation = () => page.getByRole("button", { name: question.name }).evaluate((b) => { const a = document.getElementById(b.getAttribute("aria-controls") ?? ""); return { expanded: b.getAttribute("aria-expanded"), controlsExists: !!a, answerRole: a?.getAttribute("role"), labelledby: a?.getAttribute("aria-labelledby"), labelExists: !!document.getElementById(a?.getAttribute("aria-labelledby") ?? ""), visible: a?.checkVisibility(), insideHeading: b.closest("h1,h2,h3,h4,h5,h6")?.localName ?? null }; });
    const closed = await relation();
    const opened = await hand.press(key, panel);
    const open = await relation();
    const answer = await hand.look(page.locator(`#${await page.getByRole("button", { name: question.name }).getAttribute("aria-controls")}`));
    if (key === "Enter") await picture(page, info, "public-answer");
    const answerLink = await hand.press("Tab");
    const afterLink = await hand.press("Tab");
    await hand.press("Shift+Tab");
    const back = await hand.press("Shift+Tab");
    const shut = await hand.press(key, panel);
    const shutState = await relation();
    const next = await hand.press("Tab");
    const previous = await hand.press("Shift+Tab");
    record(info, { question: brief(question), closed, opened: { same: opened.id === question.id, states: opened.states }, open, answer: { role: answer.role, name: answer.name, text: answer.text }, answerLink: brief(answerLink), afterLink: brief(afterLink), backOnQuestion: back.id === question.id, shut: { same: shut.id === question.id, state: shutState }, next: brief(next), previousIsQuestion: previous.id === question.id });
    await session.close();
  });

test("public: links that start the registration", async ({}, info) => {
  const { session, hand } = await returning();
  const { page } = session;
  const stops = (await hand.until(() => false, "Tab", 45)).stops;
  const links = await page.locator("main a:visible").evaluateAll((all) => all.filter((a) => /arbeitsuchend/i.test(a.textContent ?? "") || /oalo-ui/.test(a.getAttribute("href") ?? "")).map((a) => { const h = [...document.querySelectorAll("main h1, main h2, main h3")].filter((x) => x.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1); return { text: a.textContent?.replace(/\s+/g, " ").trim(), href: a.getAttribute("href"), under: h?.textContent?.trim(), top: Math.round(a.getBoundingClientRect().top + scrollY), look: `${getComputedStyle(a).backgroundColor} ${a.className}` }; }));
  const first = stops.findIndex(isEntry) + 1;
  await page.goto(experience.startUrl);
  await settled(session);
  const again = await Hand.on(session);
  const boundaries: string[] = [];
  for (let i = 0; i < stops.filter(isEntry).length; i++) {
    await again.reach(isEntry);
    const before = session.boundaries.length;
    await again.press("Enter", 500);
    boundaries.push(session.boundaries.slice(before).join(" ") || `stayed: ${page.url()}`);
  }
  record(info, { firstEntryAfter: first, stops: stops.map(brief), links, boundaries, text: await page.locator("main").innerText() });
  await picture(page, info, "public-page", true);
  await session.close();
});
