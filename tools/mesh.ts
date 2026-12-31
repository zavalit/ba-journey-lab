import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertIsolated, insideIsolation, runIsolated } from "@ba-lab/local-runtime";

/**
 * Runs Mesh and its browser in the sandbox that opens one port: pnpm mesh -- <suite file> [options of Mesh]
 * Mesh is taken from where the suite finds its components. What it writes stays private unless the options say otherwise.
 */
const root = fileURLToPath(new URL("../", import.meta.url));
const reports = path.join(root, ".private/reports/mesh");
const args = process.argv.slice(2).filter((a) => a !== "--");
const [suite] = args;

if (!suite || suite.startsWith("-")) {
  console.error("Usage: pnpm mesh -- <suite file> [options of Mesh]");
  process.exitCode = 1;
} else if (!insideIsolation()) process.exitCode = await runIsolated(fileURLToPath(import.meta.url), args, { openPort: true });
else
  try {
    await assertIsolated();
    const cli = createRequire(path.resolve(suite)).resolve("@ux-app-patterns/cli");
    const { runCli } = (await import(pathToFileURL(cli).href)) as { runCli(args: readonly string[]): Promise<void> };
    await runCli(["--artifacts", path.join(reports, "runs"), "--out", path.join(reports, "materialisations"), ...args]);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
