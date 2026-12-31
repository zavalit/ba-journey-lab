import type { SavedRecording } from "@ba-lab/recorder";
import type { Replica } from "./open.ts";
import type { Result } from "./repeat.ts";

export type Report = Readonly<{
  schema: "ba-lab/replica-report@1";
  recording: string;
  page: string;
  checkedAt: string;
  browser: string;
  steps: Readonly<{ same: number; different: number; notComparable: number }>;
  results: readonly Result[];
  /** Requests that the recording has no answer for. */
  unanswered: readonly Readonly<{ method: string; url: string; outcome: string }>[];
  /** Errors in the scripts of the page. */
  errors: readonly string[];
  leftOut: SavedRecording["file"]["leftOut"];
  altered: number;
}>;

export function reportOf({ name, file }: SavedRecording, { unanswered, errors, browserVersion }: Replica, results: readonly Result[]): Report {
  const count = (verdict: Result["verdict"]) => results.filter((r) => r.verdict === verdict).length;
  return {
    schema: "ba-lab/replica-report@1", recording: name, page: file.start.url, checkedAt: new Date().toISOString(), browser: `Chromium ${browserVersion}`,
    steps: { same: count("same"), different: count("different"), notComparable: count("not-comparable") }, results,
    unanswered: unanswered(), errors: [...new Set(errors)], leftOut: file.leftOut, altered: file.altered.length,
  };
}

const cell = (text: string): string => text.replace(/\s+/g, " ").replaceAll("|", "\\|").replaceAll("<", "&lt;");
const table = (head: readonly string[], rows: readonly (readonly string[])[]): string =>
  rows.length ? [head, head.map(() => "---"), ...rows].map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n") : "None.";
const verdicts = { same: "same", different: "**different**", "not-comparable": "not comparable" } as const;

export function toMarkdown({ recording, page, checkedAt, browser, steps, results, unanswered: open, errors, leftOut, altered }: Report): string {
  const first = results.find((r) => r.verdict === "different");
  const details = (r: Result) => [r.reason ?? "", ...r.differences.map((d) => `${d.what}: ${d.recorded} → ${d.replica}`)].filter(Boolean).join("; ");
  return `# Replica of ${recording}

${page}, checked on ${checkedAt.slice(0, 10)} with ${browser}, without a network.

${table(["Steps", "Number"], [["Same as recorded", String(steps.same)], ["Different", String(steps.different)], ["Not comparable", String(steps.notComparable)]])}

${first ? `The first difference is at step ${first.step}. Later ones may only follow from it.` : "No step differs from the recording."}

## Steps

${table(["Step", "Action", "Result", "Details (recorded → replica)"], results.map((r) => [String(r.step), r.action, verdicts[r.verdict], details(r)]))}

## Requests without a recorded answer

${table(["Method", "Address", "Outcome"], open.map((t) => [t.method, t.url, t.outcome]))}

## Errors in the page's scripts

${errors.length ? errors.map((e) => `- ${cell(e)}`).join("\n") : "None."}

## Left out of the recording

${altered ? `In ${altered} files, values were replaced by placeholders.\n\n` : ""}${table(["Method", "Address", "Reason"], leftOut.map((l) => [l.method, l.url, l.reason]))}
`;
}
