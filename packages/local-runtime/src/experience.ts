import { existsSync } from "node:fs";
import { CaptureError, layer, openCapture, type Capture } from "@ba-lab/capture";
import type { FixtureSet } from "@ba-lab/fixtures";

export type Experience = Readonly<{
  id: string;
  title: string;
  /** Directory of the reviewed capture, or null while none exists. */
  capture: string | null;
  /** Later captures that fill known gaps. Used when present. */
  supplements: readonly string[];
  startUrl: string;
  /** Resembles the environment the capture was made in. */
  browser: Readonly<{ locale: string; timezone: string; viewport: Readonly<{ width: number; height: number }> }>;
  fixtures: FixtureSet;
  defaultFixture: string;
  /** What to ask for when the capture is missing. */
  request: string;
}>;

export const hasCapture = (x: Experience): x is Experience & { capture: string } => x.capture !== null && existsSync(x.capture);

export function captureOf(x: Experience): Capture {
  if (!hasCapture(x)) throw new CaptureError(`${x.id} has no capture yet`);
  return layer(openCapture(x.capture), ...x.supplements.filter((s) => existsSync(s)).map(openCapture));
}
