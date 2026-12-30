import { hasCapture, type Session } from "@ba-lab/local-runtime";
import { publicExperience } from "@ba-lab/public-experience";
import { signedInExperience } from "@ba-lab/signed-in-experience";
import { test } from "@playwright/test";
import axe from "axe-core";
import { record } from "../smoke/observations.ts";
import { declineCookies } from "../smoke/support.ts";
import { cvPage, fade } from "./cv.ts";
import { begin } from "./probe.ts";

/** Automated rules give leads for a review by hand, nothing more. Each scan has a session of its own, because it adds a script to the page. */
async function scan({ page }: Session) {
  await page.evaluate(axe.source);
  return page.evaluate(async () => {
    const result = await (globalThis as unknown as { axe: typeof axe }).axe.run(document, { resultTypes: ["violations", "incomplete"] });
    const short = (all: typeof result.violations) => all.map((v) => ({ id: v.id, impact: v.impact, tags: v.tags.filter((t) => /^wcag\d|best/.test(t)), help: v.help, count: v.nodes.length, nodes: v.nodes.slice(0, 8).map((n) => ({ target: JSON.stringify(n.target), html: n.html.slice(0, 260), why: n.failureSummary?.slice(0, 260) })) }));
    return { violations: short(result.violations), toReview: short(result.incomplete), passed: result.passes.length };
  });
}

const opener = /^Eintrag hinzufügen: Ihre beruflichen/;
const openEditor = async (s: Session) => { await declineCookies(s); await s.page.getByRole("button", { name: opener }).press("Enter"); await s.page.waitForTimeout(fade + 400); };
const states: Record<string, { x: typeof cvPage; fixture: string; reach?: (s: Session) => Promise<unknown> }> = {
  "public, cookie dialog": { x: publicExperience, fixture: "public-default" },
  "public, question open": { x: publicExperience, fixture: "public-default", reach: async (s) => { await declineCookies(s); await s.page.getByRole("button", { name: /^Kann ich mich arbeitsuchend und arbeitslos/ }).press("Enter"); await s.page.waitForTimeout(fade); } },
  "profile": { x: signedInExperience, fixture: "profile-populated" },
  "profile, sorting dialog": { x: signedInExperience, fixture: "profile-populated", reach: async (s) => { await s.page.waitForTimeout(1100); await s.page.locator("#btnPersonalisierungkontakt").click(); await s.page.waitForTimeout(fade); } },
  "cv page": { x: cvPage, fixture: "profile-long-content", reach: declineCookies },
  "editor open": { x: cvPage, fixture: "profile-empty", reach: openEditor },
  "editor with messages": { x: cvPage, fixture: "profile-empty", reach: async (s) => { await openEditor(s); await s.page.locator("#erfassen-modal-ok").press("Enter"); await s.page.waitForTimeout(fade); } },
};
for (const [name, { x, fixture, reach }] of Object.entries(states))
  test(`scan: ${name}`, async ({}, info) => {
    test.skip(!hasCapture(x), "missing-input");
    const session = await begin(x, fixture);
    await reach?.(session);
    record(info, await scan(session));
    await session.close();
  });
