import path from "node:path";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  outputDir: path.join(process.env["BA_LAB_INVESTIGATION"] ?? "../../.private/reports/spike-1", "test-results"),
  fullyParallel: true,
  workers: 8,
  // Every probe starts twice from a reset. tools/investigate.ts reports where the two runs saw something different.
  repeatEach: 2,
  retries: 0,
  timeout: 90_000,
  reporter: "list",
});
