import { fileURLToPath } from "node:url";
import { assertIsolated, insideIsolation, runIsolated } from "../isolation.ts";

if (!insideIsolation()) process.exitCode = await runIsolated(fileURLToPath(import.meta.url));
else {
  await assertIsolated();
  console.log("Isolated: the operating system refuses connections and name resolution that work outside the sandbox.");
}
