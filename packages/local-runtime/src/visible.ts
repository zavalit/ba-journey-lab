import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CaptureError } from "@ba-lab/capture";
import { captureOf, hasCapture, type Experience } from "./experience.ts";
import { insideIsolation, IsolationError, runIsolated } from "./isolation.ts";
import { openSession } from "./session.ts";

/** Entry point of an app: opens its experience in a visible browser window until that window is closed. */
export async function startVisible(experience: Experience, entry: string): Promise<void> {
  try {
    const args = process.argv.slice(2).filter((a) => a !== "--");
    const { values } = parseArgs({ args, options: { fixture: { type: "string", default: experience.defaultFixture } } });
    if (!hasCapture(experience)) {
      console.error(`${experience.title}\nStatus: missing-input\n\n${experience.request}`);
      process.exitCode = 1;
      return;
    }
    const create = experience.fixtures[values.fixture];
    if (!create) throw new CaptureError(`Unknown fixture "${values.fixture}". Available: ${Object.keys(experience.fixtures).join(", ")}`);
    if (!insideIsolation()) {
      process.exitCode = await runIsolated(fileURLToPath(entry), args);
      return;
    }
    const fixture = create();
    const session = await openSession(experience, captureOf(experience), fixture, { headless: false });
    console.log(`LOCAL SIMULATION, not the BA website. ${experience.title}`);
    console.log(`Fixture ${fixture.name}: ${fixture.condition}`);
    console.log(`Chromium ${session.browserVersion}, no network. Close the window to end. Start again to reset.`);
    // Links may open further tabs, so the session lasts until the last one is closed.
    for (let tab = session.context.pages()[0]; tab; tab = session.context.pages()[0]) await tab.waitForEvent("close", { timeout: 0 }).catch(() => undefined);
    const open = new Map<string, number>();
    for (const t of session.traffic) if (t.outcome !== "asset" && t.outcome !== "api") open.set(`${t.outcome} ${t.method} ${t.url}`, (open.get(`${t.outcome} ${t.method} ${t.url}`) ?? 0) + 1);
    console.log(open.size ? "Stopped at the local boundary:" : "Every request had a local answer.");
    for (const [what, count] of open) console.log(`  ${count} x ${what}`);
    await session.close().catch(() => undefined);
  } catch (error) {
    console.error(error instanceof IsolationError || error instanceof CaptureError ? `${error.name}: ${error.message}` : error);
    process.exitCode = 1;
  }
}
