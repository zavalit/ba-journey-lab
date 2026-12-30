import path from "node:path";
import { defineConfig } from "@playwright/test";

const directory = process.env["BA_LAB_INVESTIGATION"] ?? path.resolve(import.meta.dirname, "../../.private/reports/spike-1");

export default defineConfig({
  testDir: ".",
  outputDir: path.join(directory, "test-results"),
  fullyParallel: true,
  workers: 8,
  // Every probe starts twice from a reset. tools/investigate.ts reports where the two runs saw something different.
  repeatEach: 2,
  retries: 0,
  timeout: 90_000,
  // The second one is read by tools/investigate.ts, so that the result of every probe stays with the records.
  reporter: [["list"], ["json", { outputFile: path.join(directory, "execution.json") }]],
});
