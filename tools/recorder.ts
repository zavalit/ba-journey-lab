import path from "node:path";
import { fileURLToPath } from "node:url";
import { runIsolated } from "@ba-lab/local-runtime";

/** Records invented pages with the real extension in a browser of its own, without any network. */
const root = fileURLToPath(new URL("../", import.meta.url));
const cli = path.join(root, "node_modules/@playwright/test/cli.js");
const config = path.join(root, "tests/recorder/playwright.config.ts");
process.exitCode = await runIsolated(cli, ["test", "--config", config, ...process.argv.slice(2).filter((a) => a !== "--")], { openPort: true });
