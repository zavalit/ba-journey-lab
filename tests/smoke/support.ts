import { observeFocus, type Focus, type Session } from "@ba-lab/local-runtime";

/**
 * Varies between local runs, not checked on the live pages. The login component removes a fallback element while the loader is still starting,
 * so the fallback's code is requested in some runs and not in others.
 */
const sometimes = /\/oiambk\/oiam-oauth-wc\/v1\/p-5635b72c\.entry\.js$/;

/** Requests that found no local answer. */
export const gaps = (s: Session): string[] =>
  [...new Set(s.traffic.filter((t) => t.outcome !== "asset" && t.outcome !== "api").map((t) => `${t.method} ${t.url}`))].filter((g) => !sometimes.test(g)).sort();

/** Presses Tab until the wanted element has focus and returns every stop on the way. */
export async function tabTo(session: Session, found: (f: Focus) => boolean, limit = 80): Promise<Focus[]> {
  const path: Focus[] = [];
  while (path.length < limit) {
    await session.page.keyboard.press("Tab");
    const focus = await observeFocus(session.page);
    path.push(focus);
    if (found(focus)) return path;
  }
  throw new Error(`Not reached with ${limit} Tab presses`);
}

/** Both applications ask first-time visitors about cookies. The tests decline by keyboard, as a person would. */
export async function declineCookies({ page }: Session): Promise<void> {
  await page.getByRole("button", { name: /^Alle Cookies ablehnen/ }).press("Enter");
  await page.getByRole("dialog", { name: "Cookie-Einstellungen" }).waitFor({ state: "hidden" });
}
