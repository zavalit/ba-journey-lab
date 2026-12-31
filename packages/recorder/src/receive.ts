import type { Readable, Writable } from "node:stream";
import { SignedInError } from "./examine.ts";
import { encodeMessage, readMessages } from "./framing.ts";
import { defaultLimits, Intake, type Limits, type Recording } from "./intake.ts";
import { checked, ProtocolError, signedIn, type Answer, type Decision, type Review, type Saved, type Stage, type Tell } from "./protocol.ts";

/** A complete recording that waits for a decision. Another review means that it is not possible like that. */
export type Waiting = Readonly<{ review: Review; save(decision: Decision): Readonly<{ saved: Saved }> | Readonly<{ review: Review }> }>;
export type Open = (recording: Recording, tell: Tell) => Waiting;

/** How often a stage tells how far it is, ms. Its beginning and its end are always told. */
const tellEvery = 100;

/** Where in this program a fault happened. Its message could quote a value, and Chrome keeps no log of the program. */
const placeOf = (error: unknown): string => (error instanceof Error && /([\w-]+\.ts:\d+):\d+\)?$/m.exec(error.stack ?? "")?.[1]) || "unknown";
const reasonOf = (error: unknown): string =>
  error instanceof SignedInError ? signedIn : error instanceof ProtocolError ? error.message : `The recording could not be taken over (fault at ${placeOf(error)}).`;

/**
 * Speaks with the extension for one recording. `open` gets it only after a complete end, and what it opens decides only after
 * `save`: a connection that breaks off before leaves nothing. Resolves with whether something was saved. Only answers may be
 * written to `output`. `note` learns of faults that the answer does not explain.
 */
export async function receive(input: Readable, output: Writable, open: Open, limits: Limits = defaultLimits, note: (error: unknown) => void = () => undefined): Promise<boolean> {
  const send = (answer: Answer): void => void output.write(encodeMessage(answer));
  const intake = new Intake(limits);
  let waiting: Waiting | null = null;
  let told: Readonly<{ stage: Stage; at: number }> | null = null;
  const tell: Tell = (stage, done, of) => {
    if (told?.stage === stage && done < of && performance.now() - told.at < tellEvery) return;
    told = { stage, at: performance.now() };
    send({ type: "progress", stage, done, of });
  };
  // The browser may be gone before the last answer.
  output.on("error", () => undefined);
  try {
    for await (const raw of readMessages(input)) {
      const message = checked(raw);
      if (message.type === "finish") {
        waiting = open(intake.end(message.storage), tell);
        send({ type: "review", review: waiting.review });
      } else if (message.type === "save") {
        if (!waiting) throw new ProtocolError("save before finish");
        const result = waiting.save(message);
        if ("saved" in result) {
          send({ type: "saved", saved: result.saved });
          return true;
        }
        send({ type: "review", review: result.review });
      } else {
        const answer = intake.receive(message);
        if (answer) send(answer);
      }
    }
  } catch (error) {
    send({ type: "failed", reason: reasonOf(error) });
    if (!(error instanceof ProtocolError || error instanceof SignedInError)) note(error);
  }
  return false;
}
