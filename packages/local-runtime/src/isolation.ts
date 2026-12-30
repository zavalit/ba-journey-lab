import { spawn } from "node:child_process";
import { connect, createServer, type AddressInfo, type NetConnectOpts } from "node:net";
import { fileURLToPath } from "node:url";

const guardVariable = "BA_LAB_GUARD_PORT";
export const denyEgress = fileURLToPath(new URL("../deny-egress.sb", import.meta.url));

export class IsolationError extends Error {
  override name = "IsolationError";
}

type Attempt = "connected" | "denied" | "failed";

/** macOS resolves every name through this socket, so refusing it refuses DNS. */
const resolver = { path: "/var/run/mDNSResponder" };
const listener = (port: number) => ({ host: "127.0.0.1", port });

/** One connection that stays on this machine. `denied` means the operating system refused to try. */
function attempt(target: NetConnectOpts): Promise<Attempt> {
  return new Promise((resolve) => {
    const socket = connect(target);
    const finish = (result: Attempt) => {
      socket.destroy();
      resolve(result);
    };
    socket.once("connect", () => finish("connected"));
    socket.once("error", (e: NodeJS.ErrnoException) => finish(e.code === "EPERM" || e.code === "EACCES" ? "denied" : "failed"));
  });
}

/**
 * Proves from inside the process that will start the browser that connections are refused by the operating system.
 * Both targets are known to accept connections, so a refusal can only come from the sandbox.
 */
export async function assertIsolated(): Promise<void> {
  const port = Number(process.env[guardVariable]);
  if (!Number.isInteger(port) || port <= 0) throw new IsolationError("Not started through the isolated launcher");
  for (const [name, target] of [["connections", listener(port)], ["name resolution", resolver]] as const) {
    const result = await attempt(target);
    if (result !== "denied") throw new IsolationError(`Not blocked by the operating system: ${name} (${result})`);
  }
}

export const insideIsolation = (): boolean => process.env[guardVariable] !== undefined;

/** Runs a script and everything it starts without any network. Resolves with its exit code. */
export async function runIsolated(
  script: string,
  args: readonly string[] = [],
  options: Readonly<{ profile?: string; env?: Readonly<Record<string, string>> }> = {},
): Promise<number> {
  if (process.platform !== "darwin") throw new IsolationError("Isolation is implemented for macOS only");
  let connections = 0;
  const guard = createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise<void>((resolve, reject) => guard.once("error", reject).listen(0, "127.0.0.1", resolve));
  try {
    const { port } = guard.address() as AddressInfo;
    // Control: without the sandbox both targets answer.
    for (const target of [listener(port), resolver])
      if ((await attempt(target)) !== "connected") throw new IsolationError("A guard target cannot be reached, so nothing would be proven");
    const child = spawn("/usr/bin/sandbox-exec", ["-f", options.profile ?? denyEgress, process.execPath, script, ...args], {
      stdio: "inherit",
      env: { ...process.env, ...options.env, [guardVariable]: String(port) },
    });
    const forward = (signal: NodeJS.Signals) => child.kill(signal);
    process.on("SIGINT", forward).on("SIGTERM", forward);
    const code = await new Promise<number>((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (exit, signal) => resolve(exit ?? (signal ? 1 : 0)));
    });
    process.off("SIGINT", forward).off("SIGTERM", forward);
    if (connections > 1) throw new IsolationError("Something inside the sandbox reached the guard listener");
    return code;
  } finally {
    guard.close();
  }
}
