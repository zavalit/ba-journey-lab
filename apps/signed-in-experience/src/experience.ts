import { fileURLToPath } from "node:url";
import { profileFixtures } from "@ba-lab/fixtures";
import type { Experience } from "@ba-lab/local-runtime";

const captures = (id: string) => fileURLToPath(new URL(`../../../.private/captures/${id}`, import.meta.url));

export const signedInExperience: Experience = {
  id: "A01",
  title: "A01 Complete professional experience (signed-in jobseeker)",
  capture: captures("a01-profile-2026-12-30"),
  // Header and footer texts, which the browser had cached when the page was recorded, and the separate CV application
  // and the code of its popovers.
  supplements: [captures("a01-shell-texts"), captures("a01-cv"), captures("a01-cv-popovers")],
  startUrl: "https://web.arbeitsagentur.de/profil/profil-ui/pd/",
  // Language as recorded. Window as measured on the real guidance page, in the browser the reference observations come from.
  browser: { locale: "en-US", timezone: "Europe/Berlin", viewport: { width: 1120, height: 861 } },
  fixtures: profileFixtures,
  defaultFixture: "profile-populated",
  request: "Import a reviewed capture first. See docs/capture-guide.md.",
};
