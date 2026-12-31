import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { extensionId, hostName } from "./protocol.ts";

const quoted = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`;

export const hostManifest = (launcher: string) => ({
  name: hostName,
  description: "Receives recordings of Journey Recorder on this computer",
  path: launcher,
  type: "stdio",
  allowed_origins: [`chrome-extension://${extensionId}/`],
});

/**
 * Tells a browser which script receives recordings. `profile` is the folder of the browser's user data, `launchers` where the starting
 * file goes. That file names Node by its full path, because Chrome does not start programs with the settings of a shell.
 */
export function register(profile: string, launchers: string, program: string, environment: Readonly<Record<string, string>> = {}): string {
  mkdirSync(launchers, { recursive: true });
  const launcher = path.join(launchers, "journey-recorder-host.sh");
  const settings = Object.entries(environment).map(([k, v]) => `${k}=${quoted(v)}`);
  writeFileSync(launcher, `#!/bin/sh\nexec env ${[...settings, quoted(process.execPath), quoted(program)].join(" ")} "$@"\n`);
  chmodSync(launcher, 0o755);
  const folder = path.join(profile, "NativeMessagingHosts");
  mkdirSync(folder, { recursive: true });
  const manifest = path.join(folder, `${hostName}.json`);
  writeFileSync(manifest, JSON.stringify(hostManifest(launcher), null, 2) + "\n");
  return manifest;
}
