import { type Open, receive } from "@ba-lab/recorder";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

/** The receiving program of the tests. It writes what arrived, which only invented pages allow. Chrome starts it. */
const report = process.env["JOURNEY_RECORDER_EXPERIMENT"]!;
const withBodies = process.env["JOURNEY_RECORDER_EXPERIMENT_BODIES"] === "1";
const write: Open = ({ page, environment, steps, resources, storage }) => ({
  review: { name: "experiment", hosts: [], questions: [], replaced: 0 },
  save: () => {
    writeFileSync(report, JSON.stringify({
      page, environment, steps, storage, maxRss: process.resourceUsage().maxRSS * 1024,
      resources: resources.map(({ resource, body }) => ({
        ...resource, length: body?.length ?? null, sha256: body && createHash("sha256").update(body).digest("hex"), ...(withBodies && body ? { body: body.toString("base64") } : {}),
      })),
    }));
    const bytes = resources.reduce((sum, { body }) => sum + (body?.length ?? 0), 0);
    return { saved: { name: "experiment", files: resources.filter((r) => r.body).length, bytes, leftOut: resources.filter((r) => r.resource.missing).length, steps: steps.length, commands: [] } };
  },
});
process.exitCode = (await receive(process.stdin, process.stdout, write)) ? 0 : 1;
process.stdin.destroy();
