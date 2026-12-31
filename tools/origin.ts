import path from "node:path";
import { fileURLToPath } from "node:url";
import { runIsolated } from "@ba-lab/local-runtime";

/** Checks what a browser of somebody else gets to see through the open port. */
const root = fileURLToPath(new URL("../", import.meta.url));
const cli = path.join(root, "node_modules/@playwright/test/cli.js");
const config = path.join(root, "tests/origin/playwright.config.ts");
process.exitCode = await runIsolated(cli, ["test", "--config", config, ...process.argv.slice(2).filter((a) => a !== "--")], { openPort: true });
