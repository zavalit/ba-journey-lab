import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureOf, hasCapture, runIsolated } from "@ba-lab/local-runtime";
import { publicExperience } from "@ba-lab/public-experience";
import { signedInExperience } from "@ba-lab/signed-in-experience";

/**
 * Runs the investigation probes. They record what happens and judge nothing.
 * A difference between two runs from the same reset is a result here, so it is reported and does not fail the command.
 * With a filter, only the matching records are replaced: pnpm investigate -- editor
 */
const root = fileURLToPath(new URL("../", import.meta.url));
const directory = path.join(root, ".private/reports/spike-1");
const observations = path.join(directory, "observations");
const args = process.argv.slice(2).filter((a) => a !== "--");
if (args.length === 0) for (const d of ["observations", "screens"]) rmSync(path.join(directory, d), { recursive: true, force: true });
mkdirSync(observations, { recursive: true });

const git = (...a: string[]) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8" }).trim();
const version = (name: string) => (JSON.parse(readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8")) as { version: string }).version;
const experiences = [publicExperience, signedInExperience];
writeFileSync(path.join(directory, "run.json"), JSON.stringify({
  startedAt: new Date().toISOString(), filter: args, revision: git("rev-parse", "HEAD"), uncommitted: git("status", "--short").split("\n").filter(Boolean),
  system: `${os.type()} ${os.release()} ${os.arch()}`, node: process.version, playwright: version("@playwright/test"), axe: version("axe-core"),
  captures: experiences.map((x) => ({ journey: x.id, captures: [x.capture, ...x.supplements].filter((c) => c !== null && existsSync(c)).map((c) => path.basename(c!)), capturedOn: hasCapture(x) ? captureOf(x).manifest.source.capturedOn : null })),
}, null, 2) + "\n");

const cli = path.join(root, "node_modules/@playwright/test/cli.js");
const code = await runIsolated(cli, ["test", "--config", path.join(root, "tests/spike-1/playwright.config.ts"), ...args], {
  env: { BA_LAB_OBSERVATIONS: observations, BA_LAB_INVESTIGATION: directory },
});

const [first, second] = ["0", "1"].map((run) => path.join(observations, run)).map((d) => new Map((existsSync(d) ? readdirSync(d) : []).map((f) => [f, readFileSync(path.join(d, f), "utf8")])));
const names = [...new Set([...first!.keys(), ...second!.keys()])].sort();
const varying = names.filter((n) => first!.get(n) !== second!.get(n));
writeFileSync(path.join(directory, "repeatability.json"), JSON.stringify({ records: names.length, identical: names.length - varying.length, varying }, null, 2) + "\n");
console.log(`${names.length} records, ${names.length - varying.length} identical in both runs. No request left this machine.`);
for (const n of varying) console.log(`Differs between the two runs: ${n}`);
process.exitCode = code;
