import { CaptureError } from "@ba-lab/capture";
import { insideIsolation, IsolationError, runIsolated } from "@ba-lab/local-runtime";
import { openRecording, type SavedRecording } from "@ba-lab/recorder";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = path.resolve(import.meta.dirname, "../../..");
export const reports = path.join(root, ".private/reports/replica");

/** Starts a command for one recording inside the sandbox. Resolves with nothing outside of it. */
export async function forRecording(entry: string, work: (recording: SavedRecording) => Promise<void>): Promise<void> {
  const args = process.argv.slice(2).filter((a) => a !== "--");
  try {
    const { values: { folder }, positionals: [name] } = parseArgs({ args, allowPositionals: true, options: { folder: { type: "string", default: path.join(root, ".private/recordings") } } });
    if (!name) {
      const names = readdirSync(folder, { withFileTypes: true }).filter((f) => f.isDirectory()).map((f) => `\n  ${f.name}`);
      console.error(`Name a recording:${names.join("") || " there is none yet"}`);
      process.exitCode = 1;
      return;
    }
    const recording = openRecording(folder, name);
    if (insideIsolation()) await work(recording);
    else process.exitCode = await runIsolated(fileURLToPath(entry), args, { openPort: true });
  } catch (error) {
    console.error(error instanceof IsolationError || error instanceof CaptureError || (error instanceof Error && !insideIsolation()) ? error.message : error);
    process.exitCode = 1;
  }
}
