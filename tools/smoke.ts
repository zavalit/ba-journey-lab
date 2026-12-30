import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runIsolated } from "@ba-lab/local-runtime";

const root = fileURLToPath(new URL("../", import.meta.url));
const observations = path.join(root, ".private/reports/smoke");
rmSync(observations, { recursive: true, force: true });

const cli = path.join(root, "node_modules/@playwright/test/cli.js");
let code = await runIsolated(cli, ["test", ...process.argv.slice(2).filter((a) => a !== "--")], { env: { BA_LAB_OBSERVATIONS: observations } });

const names = existsSync(path.join(observations, "0")) ? readdirSync(path.join(observations, "0")) : [];
for (const name of names) {
  const [first, second] = ["0", "1"].map((run) => path.join(observations, run, name)).map((f) => (existsSync(f) ? readFileSync(f, "utf8") : null));
  if (first !== second) {
    console.error(`Not reproducible: ${name} differs between two runs from the same reset`);
    code ||= 1;
  }
}
if (code === 0) console.log(`Reproducible: ${names.length} recorded observations are identical in both runs. No request left this machine.`);
process.exitCode = code;
