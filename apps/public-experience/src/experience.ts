import { fileURLToPath } from "node:url";
import { publicFixtures } from "@ba-lab/fixtures";
import type { Experience } from "@ba-lab/local-runtime";

const page = "https://www.arbeitsagentur.de/arbeitslos-arbeit-finden/arbeitslosengeld/ihre-schritte-wenn-sie-arbeitslos-werden/wie-sie-sich-arbeitsuchend-melden";

export const publicExperience: Experience = {
  id: "P01",
  title: "P01 Information about a missing activation code (public)",
  capture: fileURLToPath(new URL("../../../.private/captures/p01-guidance", import.meta.url)),
  supplements: [],
  startUrl: page,
  browser: { locale: "de-DE", timezone: "Europe/Berlin", viewport: { width: 1120, height: 861 } },
  fixtures: publicFixtures,
  defaultFixture: "public-default",
  request: `Needed: a recording of the public guidance page, made signed out.
  1. Open a Chrome Guest window, then DevTools > Network. Tick "Preserve log" and "Disable cache".
  2. Load ${page}
     and note your choice in the cookie dialog.
  3. Open the FAQ about registering without a Freischaltcode, close it, then press Tab once.
  4. Export the sanitized HAR and run:
     pnpm capture:sanitize -- <file.har> p01-guidance --page ${page} --signed-out
docs/capture-guide.md has the details.`,
};
