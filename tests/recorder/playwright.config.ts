import path from "node:path";
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  outputDir: path.resolve(import.meta.dirname, "../../.private/reports/test-results-recorder"),
  // The sandbox opens one port, so one origin is served at a time.
  workers: 1,
  retries: 0,
  timeout: 90_000,
  reporter: "list",
});
