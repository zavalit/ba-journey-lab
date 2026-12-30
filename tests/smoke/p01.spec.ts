import { captureOf, hasCapture, observeFocus, openSession, outlineOfPage, settled, type Session } from "@ba-lab/local-runtime";
import { publicExperience as experience } from "@ba-lab/public-experience";
import { expect, test } from "@playwright/test";
import { record } from "./observations.ts";
import { declineCookies, gaps, tabTo } from "./support.ts";

test.skip(!hasCapture(experience), "missing-input: no reviewed P01 capture on this machine");

const question = "Kann ich mich arbeitsuchend und arbeitslos melden, wenn ich den Freischaltcode noch nicht erhalten habe?";
/** The video player belongs to another company and is not part of the capture. */
const knownGaps = ["GET https://e.video-cdn.net/watch?video-id&player-id"];

async function start(): Promise<Session> {
  const session = await openSession(experience, captureOf(experience), experience.fixtures["public-default"]!(), { headless: true });
  await settled(session);
  return session;
}

test("p01: the guidance page loads, asks about cookies and shows the question closed", async ({}, info) => {
  const session = await start();
  const cookies = { focus: await observeFocus(session.page), dialog: await session.page.getByRole("dialog", { name: "Cookie-Einstellungen" }).ariaSnapshot() };
  await declineCookies(session);
  await expect(session.page.getByRole("heading", { level: 1, name: "Wie Sie sich arbeitsuchend melden" })).toBeVisible();
  await expect(session.page.getByRole("button", { name: question, expanded: false })).toBeVisible();
  expect(gaps(session)).toEqual(knownGaps);
  record(info, { cookies, afterCookies: await observeFocus(session.page), outline: await outlineOfPage(session.page) });
  await session.close();
});

test("p01: the question opens and closes by keyboard", async ({}, info) => {
  const session = await start();
  const { page } = session;
  await declineCookies(session);
  const path = await tabTo(session, (f) => f.name === question);
  const button = page.getByRole("button", { name: question });
  const answer = page.locator(`[id="${await button.getAttribute("aria-controls")}"]`);
  await expect(answer).toBeHidden();
  const press = async (key: string) => {
    await page.keyboard.press(key);
    await page.waitForTimeout(600); // the panel moves for about a third of a second
    return observeFocus(page);
  };
  const opened = await press("Enter");
  await expect(answer).toBeVisible();
  await expect(answer).toContainText("auch ohne Eingabe des Freischaltcodes");
  const text = await answer.ariaSnapshot();
  const closed = await press("Enter");
  await expect(answer).toBeHidden();
  const nextStop = await press("Tab");
  // Confirmed on the real page, see docs/fidelity.md.
  expect(opened).toMatchObject({ role: "button", name: question, states: { expanded: true } });
  expect(nextStop).toMatchObject({ role: "button", name: "Warum benötige ich einen Freischaltcode?" });
  record(info, { path, opened, answer: text, closed, nextStop });
  await session.close();
});

test("p01: the registration entry leads out of the capture", async ({}, info) => {
  const session = await start();
  await declineCookies(session);
  const entry = session.page.getByRole("link", { name: "Arbeitsuchend melden" }).and(session.page.locator('[href*="/oalo-ui/"]')).first();
  await entry.press("Enter");
  await expect.poll(() => session.boundaries).toEqual(["https://web.arbeitsagentur.de/vermittlung/oalo-ui/pd/arbeitsuchendmeldung?reglevel=pin"]);
  record(info, { boundary: session.boundaries, url: session.page.url() });
  await session.close();
});
