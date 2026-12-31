import { describe } from "@ba-lab/local-runtime";
import { missingPage } from "../missing.ts";
import { openReplica } from "../open.ts";
import { forRecording } from "../run.ts";

/** Opens a recording in a visible window until it is closed. */
await forRecording(import.meta.url, async (recording) => {
  const explain = (address: URL): string => {
    console.log(`Not in the recording: ${describe(address)}`);
    return missingPage(address);
  };
  const replica = await openReplica(recording, { headless: false, explain });
  console.log(`LOCAL REPLICA of ${recording.file.start.url}, not the website.`);
  console.log(`Chromium ${replica.browserVersion}, no network. Close the window to end.`);
  const context = replica.page.context();
  // Links may open further tabs, so it lasts until the last one is closed.
  for (let tab = context.pages()[0]; tab; tab = context.pages()[0]) await tab.waitForEvent("close", { timeout: 0 }).catch(() => undefined);
  const open = replica.unanswered();
  console.log(open.length ? "The recording has no answer for:" : "Every request had a recorded answer.");
  for (const { outcome, method, url } of open) console.log(`  ${outcome} ${method} ${url}`);
  await replica.close();
});
