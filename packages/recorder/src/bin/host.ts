import path from "node:path";
import { keepIn, receive } from "../index.ts";

/** The receiving program. Chrome starts it for each recording, and reads its answers from the standard output. */
const folder = process.env["JOURNEY_RECORDINGS"] ?? path.resolve(import.meta.dirname, "../../../../.private/recordings");
const commands = (name: string) => [`pnpm replica -- ${name}`, `pnpm replica:check -- ${name}`];
// Chrome keeps the standard error of a program nowhere. The place of a fault helps, its message could quote a value.
const note = (error: unknown) => process.stderr.write(`Journey Recorder: ${error instanceof Error ? `${error.name}\n${error.stack?.split("\n").filter((l) => /^\s+at /.test(l)).join("\n")}` : "fault"}\n`);

process.exitCode = (await receive(process.stdin, process.stdout, keepIn(folder, commands), undefined, note)) ? 0 : 1;
process.stdin.destroy();
