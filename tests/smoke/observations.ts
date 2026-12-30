import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { TestInfo } from "@playwright/test";

/** Stores what a test saw, so that two runs from a reset can be compared afterwards. */
export function record(info: TestInfo, observed: unknown): void {
  const directory = path.join(process.env["BA_LAB_OBSERVATIONS"]!, String(info.repeatEachIndex));
  mkdirSync(directory, { recursive: true });
  writeFileSync(path.join(directory, `${info.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.json`), JSON.stringify(observed, null, 2) + "\n");
}
