import { connect, createServer } from "node:net";
import { assertIsolated, IsolationError, openPort } from "../src/isolation.ts";
// Exit code 3 keeps a missing port apart from any other failure.
await assertIsolated();
const codeOf = (e: NodeJS.ErrnoException) => e.code ?? "failed";
const listen = (port: number) => new Promise<string>((resolve) => { const s = createServer((c) => c.end()); s.unref(); s.once("error", (e) => resolve(codeOf(e))).listen(port, "127.0.0.1", () => resolve("open")); });
const reach = (port: number) => new Promise<string>((resolve) => { const s = connect({ host: "127.0.0.1", port }, () => { s.destroy(); resolve("open"); }); s.once("error", (e) => resolve(codeOf(e))); });
try {
  const port = openPort();
  const other = port === 65535 ? port - 1 : port + 1;
  const seen = [await listen(port), await reach(port), await listen(other), await reach(other)];
  if (seen.join() !== "open,open,EPERM,EPERM") throw new Error(`Unexpected: ${seen.join()}`);
} catch (error) {
  if (process.env["BA_LAB_VERBOSE"]) console.error(error);
  process.exit(error instanceof IsolationError ? 3 : 1);
}
