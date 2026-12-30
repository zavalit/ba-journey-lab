import { captureOf, hasCapture, observeFocus, openSession, outlineOfPage, settled, type Session } from "@ba-lab/local-runtime";
import { signedInExperience } from "@ba-lab/signed-in-experience";
import { expect, test } from "@playwright/test";
import { record } from "./observations.ts";
import { declineCookies, gaps, tabTo } from "./support.ts";

/** The profile links here. Starting on this page directly keeps the tests short. */
const experience = { ...signedInExperience, startUrl: "https://www.arbeitsagentur.de/arbeitslos-melden/pd/lebenslauf?ursprung=profil" };
test.skip(!hasCapture(experience) || !captureOf(experience).manifest.assets.some((a) => experience.startUrl.startsWith(a.url)), "missing-input: no reviewed capture of the CV page on this machine");

const add = "Eintrag hinzufügen: Ihre beruflichen Tätigkeiten der letzten 3 Jahre";
/** The code of the help popovers, which the recording did not load. */
const knownGaps = ["GET https://www.arbeitsagentur.de/arbeitslos-melden/chunk-A4NKCIKI.js"];

async function start(fixture: string): Promise<Session> {
  const session = await openSession(experience, captureOf(experience), experience.fixtures[fixture]!(), { headless: true });
  await settled(session);
  await declineCookies(session);
  return session;
}
const editor = (s: Session) => s.page.getByRole("dialog").filter({ has: s.page.getByRole("heading", { name: "Berufliche Tätigkeit" }) });
const jobs = (s: Session) => s.page.getByRole("table", { name: "Berufliche Tätigkeiten" });
const pause = (s: Session) => s.page.waitForTimeout(600); // the dialog fades in and out

async function openEditor(session: Session): Promise<void> {
  await session.page.getByRole("button", { name: add }).press("Enter");
  await expect(editor(session)).toBeVisible();
  await pause(session);
}

/** Jobs shown at first. The page lists five and offers the rest behind "Mehr anzeigen". */
const shown = { "profile-empty": 0, "profile-populated": 2, "profile-long-content": 5, "profile-incomplete": 1 };
for (const [fixture, count] of Object.entries(shown))
  test(`a01: the CV page loads with ${fixture}`, async ({}, info) => {
    const session = await start(fixture);
    await expect(session.page.getByRole("button", { name: add })).toBeVisible();
    await expect(jobs(session).getByRole("row")).toHaveCount(count + 1); // and the header
    expect(knownGaps).toEqual(expect.arrayContaining(gaps(session)));
    record(info, { table: await jobs(session).ariaSnapshot(), outline: await outlineOfPage(session.page) });
    await session.close();
  });

test("a01: the entry editor opens by keyboard and is cancelled", async ({}, info) => {
  const session = await start("profile-populated");
  const { page } = session;
  const path = await tabTo(session, (f) => f.name === add);
  await page.keyboard.press("Enter");
  await expect(editor(session)).toBeVisible();
  await pause(session);
  const opened = await observeFocus(page);
  const stops = await tabTo(session, (f) => f.element === opened.element);
  await page.keyboard.press("Escape");
  await pause(session);
  const escape = { stillOpen: await editor(session).isVisible(), focus: await observeFocus(page) };
  await editor(session).getByRole("button", { name: "Abbrechen" }).press("Enter");
  await expect(editor(session)).toBeHidden();
  await pause(session);
  const cancelled = await observeFocus(page);
  // Confirmed on the real page, see docs/fidelity.md.
  expect(opened).toMatchObject({ role: "combobox", name: "Beruf\u00a0*" }); // the original label has a non-breaking space
  expect(escape.stillOpen).toBe(true);
  expect(cancelled).toMatchObject({ role: "button", name: add });
  record(info, { path, opened, stops, escape, cancelled, table: await jobs(session).ariaSnapshot() });
  await session.close();
});

test("a01: saving an empty form reports what is missing", async ({}, info) => {
  const session = await start("profile-empty");
  await openEditor(session);
  await editor(session).getByRole("button", { name: "Speichern" }).press("Enter");
  await expect(editor(session).getByRole("alert")).toHaveCount(2);
  await pause(session); // the form moves the focus after the messages appear
  record(info, { focus: await observeFocus(session.page), alerts: await editor(session).getByRole("alert").allInnerTexts() });
  await session.close();
});

test("a01: an entry is filled in and saved, and a reset removes it", async ({}, info) => {
  const session = await start("profile-empty");
  const { page } = session;
  await openEditor(session);
  await page.keyboard.type("Buchh", { delay: 40 });
  const suggestions = page.locator('[role="option"]'); // not the options of the country list, which is a select element
  await expect(suggestions).toHaveCount(2);
  await page.keyboard.press("ArrowDown");
  const suggested = await observeFocus(page);
  await suggestions.filter({ hasText: "Buchhändler/in" }).click();
  const form = editor(session);
  await expect(form.getByRole("combobox", { name: "Beruf *" })).toHaveValue("Buchhändler/in");
  await form.getByRole("textbox", { name: "Arbeitgeber" }).fill("Buchhandlung Beispiel");
  await form.getByRole("combobox", { name: "Monat" }).first().selectOption("März");
  await form.getByRole("spinbutton", { name: "Beginn Jahr" }).fill("2024");
  await form.getByRole("combobox", { name: "Monat" }).last().selectOption("Juni");
  await form.getByRole("spinbutton", { name: "Ende Jahr" }).fill("2025");
  await form.getByRole("button", { name: "Speichern" }).press("Enter");
  await expect(form).toBeHidden();
  await expect(jobs(session)).toContainText("03/2024 - 06/2025");
  await expect(jobs(session)).toContainText("noch nicht übermittelt");
  await pause(session);
  record(info, { suggested, saved: await observeFocus(page), table: await jobs(session).ariaSnapshot() });
  expect(knownGaps).toEqual(expect.arrayContaining(gaps(session)));
  await session.close();

  const again = await start("profile-empty");
  await expect(jobs(again)).not.toContainText("2024");
  await again.close();
});
