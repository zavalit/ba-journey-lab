import { hasCapture, captureOf, type Session } from "@ba-lab/local-runtime";
import { signedInExperience } from "@ba-lab/signed-in-experience";
import type { Locator } from "playwright-core";
import { declineCookies } from "../smoke/support.ts";
import { begin, brief, Hand, precondition, type Setting, type Stop } from "./probe.ts";

/** The CV page, opened directly. The way there from the profile is a probe of its own. */
export const cvPage = { ...signedInExperience, startUrl: "https://www.arbeitsagentur.de/arbeitslos-melden/pd/lebenslauf?ursprung=profil" };
export const missing = !hasCapture(cvPage) || !captureOf(cvPage).manifest.assets.some((a) => cvPage.startUrl.startsWith(a.url));

export const isAdd = (s: Stop) => s.name.startsWith("Eintrag hinzufügen: Ihre beruflichen");
export const fade = 600;

/** Setup, not evidence: the cookie dialog is answered through a locator. */
export async function openCv(fixture = "profile-populated", setting?: Setting): Promise<{ session: Session; hand: Hand }> {
  const session = await begin(cvPage, fixture, setting);
  await declineCookies(session);
  return { session, hand: await Hand.on(session) };
}

export const dialogs = (s: Session): Locator => s.page.getByRole("dialog").filter({ visible: true });

/** From the start of the page to the open editor with real keys only. */
export async function openEditor(hand: Hand): Promise<{ opener: Stop; first: Stop }> {
  const { reached } = await hand.reach(isAdd);
  const first = await hand.press("Enter", fade + 400);
  precondition(await hand.page.getByRole("dialog").filter({ visible: true }).count() === 1, "exactly one dialog is open");
  precondition(first.within.some((w) => w.startsWith("dialog")), `the focus is inside the dialog, not on ${brief(first)}`);
  return { opener: reached, first };
}

/** Everything the form holds, read without touching it. */
export const values = (s: Session) =>
  s.page.locator("#erfassen-modal").locator("input, select, textarea").evaluateAll((all) =>
    Object.fromEntries((all as (HTMLInputElement | HTMLSelectElement)[]).map((e) => [e.id, e.type === "checkbox" ? String((e as HTMLInputElement).checked) : e instanceof HTMLSelectElement ? (e.selectedOptions[0]?.textContent ?? "").trim() : e.value]).filter(([, v]) => v !== "" && v !== "false")));

/** Visible messages in the dialog and the fields that refer to them. */
export const messages = (s: Session) =>
  s.page.locator("#erfassen-modal").evaluate((d) => [...d.querySelectorAll<HTMLElement>(".ba-error, [role=alert]")].filter((e) => e.matches("[role=alert]") && e.checkVisibility() && e.textContent?.trim())
    .map((e) => ({ text: e.textContent!.trim(), describes: [...d.querySelectorAll(`[aria-describedby~="${e.id}"]`)].map((x) => `${x.localName}${x.id ? `#${x.id}` : ""}`) })));
