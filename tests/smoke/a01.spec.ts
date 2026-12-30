import { fictionalPerson } from "@ba-lab/fixtures";
import { captureOf, hasCapture, observeFocus, openSession, outlineOfPage, settled, type Session } from "@ba-lab/local-runtime";
import { signedInExperience as experience } from "@ba-lab/signed-in-experience";
import { expect, test } from "@playwright/test";
import { record } from "./observations.ts";
import { gaps, tabTo } from "./support.ts";

test.skip(!hasCapture(experience), "missing-input: no reviewed A01 capture on this machine");

const link = "Abschlüsse und Berufserfahrung erfassen";
/** Requests the page makes that the capture cannot answer. A new entry here is a new gap and fails the test. */
const knownGaps = ["POST https://rest.arbeitsagentur.de/aue/api/pd/v1/log"];

/** In the captured code, each section checks once per second whether it is visible. The sorting dialog lists what that check last saw. */
const sectionCheck = 1100;

async function start(fixture: string): Promise<Session> {
  const session = await openSession(experience, captureOf(experience), experience.fixtures[fixture]!(), { headless: true });
  await settled(session);
  await session.page.waitForTimeout(sectionCheck);
  return session;
}
for (const fixture of Object.keys(experience.fixtures))
  test(`a01: the profile page loads with ${fixture}`, async ({}, info) => {
    const session = await start(fixture);
    await expect(session.page.getByText(fictionalPerson.name).first()).toBeVisible();
    await expect(session.page.getByRole("link", { name: link })).toBeVisible();
    expect(knownGaps).toEqual(expect.arrayContaining(gaps(session)));
    expect(session.boundaries).toEqual([]);
    record(info, { gaps: gaps(session), outline: await outlineOfPage(session.page) });
    await session.close();
  });

test("a01: the career link is reached by keyboard and opens the CV page", async ({}, info) => {
  const session = await start("profile-populated");
  const path = await tabTo(session, (f) => f.name === link);
  expect(path.at(-1)).toMatchObject({ role: "link", name: link });
  await session.page.keyboard.press("Enter");
  await expect(session.page.getByRole("heading", { level: 1, name: "Ihre Abschlüsse und Berufserfahrung" })).toBeVisible();
  await settled(session);
  expect(session.boundaries).toEqual([]);
  record(info, { path, url: session.page.url(), after: await observeFocus(session.page) });
  await session.close();
});

test("a01: the sorting dialog opens and closes by keyboard", async ({}, info) => {
  const session = await start("profile-populated");
  const path = await tabTo(session, (f) => f.role === "button" && f.name === "Sektionen anordnen");
  const dialog = session.page.getByRole("dialog").filter({ visible: true });
  await expect(dialog).toHaveCount(0);
  await session.page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(1);
  await session.page.waitForTimeout(500);
  const opened = { focus: await observeFocus(session.page), dialog: await dialog.ariaSnapshot() };
  await session.page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await session.page.waitForTimeout(500);
  record(info, { before: path.at(-1), opened, closed: await observeFocus(session.page) });
  await session.close();
});

const parts = 3;
for (let part = 0; part < parts; part++)
  test(`a01: every content control can be activated, part ${part + 1} of ${parts}`, async ({}, info) => {
    let session = await start("profile-populated");
    const controls = () => session.page.locator("#page-profil").locator("a:visible, button:visible");
    /** Which controls exist and whether the login component still considers the person signed in. */
    const condition = async () => ({
      names: await controls().evaluateAll((all) => all.map((e) => (e.getAttribute("aria-label") ?? e.textContent ?? "").replace(/\s+/g, " ").trim() || `(${e.id || e.localName})`)),
      login: await session.page.evaluate(() => sessionStorage.getItem("oiam-oauth-wc-state")),
      url: session.page.url(),
    });
    const initial = await condition();
    expect(initial.names.length).toBeGreaterThan(30);
    const outcomes: { name: string; leads: string }[] = [];
    for (let i = part; i < initial.names.length; i += parts) {
      const { page } = session;
      const before = session.boundaries.length;
      const requests = session.traffic.length;
      await controls().nth(i).focus();
      await page.keyboard.press("Enter");
      await page.waitForTimeout(400);
      // The CV page drops "?ursprung=profil" from its address once it has started, so read the address only afterwards.
      if (session.traffic.length !== requests) await settled(session);
      const left = session.boundaries.slice(before).map((u) => u.split("?")[0]).join(" ");
      const dialog = page.getByRole("dialog").filter({ visible: true });
      // The CV page greets with a cookie dialog of its own, which is not an effect of the control.
      const opened = page.url() === initial.url && (await dialog.count()) > 0;
      if (opened) {
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await page.waitForTimeout(400);
      }
      const after = await condition();
      const changed = JSON.stringify(after) !== JSON.stringify(initial);
      outcomes.push({ name: initial.names[i]!, leads: [left, opened && "opens a dialog", changed && (after.url === initial.url ? "changes the page" : `opens ${after.url}`)].filter(Boolean).join(", ") || "no visible effect" });
      // The next control must start from the same condition, or it would be a different one.
      if (changed) {
        await session.close();
        session = await start("profile-populated");
        expect(await condition()).toEqual(initial);
      }
    }
    record(info, outcomes);
    await session.close();
  });
