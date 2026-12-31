import { homedir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { extensionId, register } from "../index.ts";

/** Tells Chrome on this computer about the receiving program. Has to run again if this folder moves. */
const { values } = parseArgs({ args: process.argv.slice(2).filter((a) => a !== "--"), options: { profile: { type: "string", default: path.join(homedir(), "Library/Application Support/Google/Chrome") } } });
const root = path.resolve(import.meta.dirname, "../../../..");
const manifest = register(path.resolve(values.profile), path.join(root, ".private/recorder"), path.join(import.meta.dirname, "host.ts"));
console.log(`Chrome now starts the receiving program for the extension ${extensionId}, and for no other.
Recordings go to ${path.join(root, ".private/recordings")}
To undo it, delete ${manifest}`);
