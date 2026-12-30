import { assertIsolated } from "../src/isolation.ts";
// Exit code 3 keeps a refused guard apart from any other failure.
await assertIsolated().catch((e: Error) => {
  if (process.env["BA_LAB_VERBOSE"]) console.error(e.message);
  process.exit(3);
});
