import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/smoke",
  outputDir: ".private/reports/test-results",
  fullyParallel: true,
  workers: 6,
  // Every test runs twice from a fresh browser. tools/smoke.ts compares what the two runs saw.
  repeatEach: 2,
  retries: 0,
  timeout: 45_000,
  reporter: "list",
});
