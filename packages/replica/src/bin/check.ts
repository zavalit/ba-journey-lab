import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openReplica } from "../open.ts";
import { repeat } from "../repeat.ts";
import { reportOf, toMarkdown } from "../report.ts";
import { forRecording, reports } from "../run.ts";

/** Repeats the steps of a recording in its replica and writes down what differs. Fails if something does. */
await forRecording(import.meta.url, async (recording) => {
  const replica = await openReplica(recording, { headless: true });
  try {
    const results = await repeat(replica, recording.file.steps, ({ step, action, verdict, reason, differences }) =>
      console.log(`${step}. ${action}: ${verdict}${[reason, ...differences.map((d) => `${d.what}: ${d.recorded} → ${d.replica}`)].filter(Boolean).map((d) => `\n     ${d}`).join("")}`));
    const report = reportOf(recording, replica, results);
    mkdirSync(reports, { recursive: true });
    writeFileSync(path.join(reports, `${recording.name}.json`), JSON.stringify(report, null, 2) + "\n");
    writeFileSync(path.join(reports, `${recording.name}.md`), toMarkdown(report));
    const { same, different, notComparable } = report.steps;
    console.log(`\n${same} steps the same, ${different} different, ${notComparable} not comparable. ${report.unanswered.length} requests without a recorded answer.\nReport: .private/reports/replica/${recording.name}.md`);
    if (different) process.exitCode = 1;
  } finally {
    await replica.close();
  }
});
