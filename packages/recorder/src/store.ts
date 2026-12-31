import { type Capture, openCapture, writeCapture } from "@ba-lab/capture";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { compose, type RecordingFile } from "./compose.ts";
import { examine, hostsOf, questionsOf } from "./examine.ts";
import type { Recording } from "./intake.ts";
import type { Problem, Review } from "./protocol.ts";
import type { Open } from "./receive.ts";

const recordingName = "recording.json";
const isName = (name: string): boolean => /^[a-z0-9][a-z0-9-]{0,79}$/.test(name);

export type SavedRecording = Readonly<{ name: string; capture: Capture; file: RecordingFile }>;

/** Opens a saved recording. Every file is checked against its digest. */
export function openRecording(folder: string, name: string): SavedRecording {
  if (!isName(name)) throw new Error("This is not the name of a recording");
  const directory = path.join(folder, name);
  if (!existsSync(path.join(directory, recordingName))) throw new Error(`There is no recording ${name} in ${folder}`);
  const file = JSON.parse(readFileSync(path.join(directory, recordingName), "utf8")) as RecordingFile;
  if (file.schema !== "ba-lab/recording@1") throw new Error("This recording was made by another version");
  return { name, capture: openCapture(directory), file };
}

function suggestedName({ page }: Recording, isFree: (name: string) => boolean): string {
  const host = new URL(page).hostname.replace(/^www\./, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "page";
  const base = `${host}-${new Date().toISOString().slice(0, 10)}`;
  let name = base;
  for (let n = 2; !isFree(name); n += 1) name = `${base}-${n}`;
  return name;
}

/** Keeps recordings in `folder`. Until a decision is possible, nothing of a recording is written. */
export const keepIn = (folder: string, commands: (name: string) => readonly string[] = () => []): Open => (recording, tell) => {
  const isFree = (name: string) => !existsSync(path.join(folder, name));
  const examined = examine(recording, tell);
  const review: Review = { name: suggestedName(recording, isFree), hosts: hostsOf(examined.items), questions: questionsOf(examined), replaced: examined.found };
  tell("questions", 1, 1);
  return {
    review,
    save({ name, answers, without }) {
      const again = (problem: Problem) => ({ review: { ...review, name, problem } });
      if (!isName(name)) return again("name-invalid");
      if (!isFree(name)) return again("name-taken");
      const composed = compose(examined, name, { answers, without });
      if (!composed) return again("page-left-out");
      const { manifest, files, file } = composed;
      writeCapture(path.join(folder, name), manifest, new Map([...files, [recordingName, Buffer.from(JSON.stringify(file, null, 2) + "\n")]]));
      const bytes = [...files.values()].reduce((sum, body) => sum + body.length, 0);
      return { saved: { name, files: files.size, bytes, leftOut: file.leftOut.length, steps: file.steps.length, commands: commands(name) } };
    },
  };
};
