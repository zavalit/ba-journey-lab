import { settled } from "@ba-lab/local-runtime";
import type { Address, StoredStep } from "@ba-lab/recorder";
import { isExactlyAt, shown } from "./address.ts";
import { dialogDifferences, elementDifferences, hasOpenName, naming, type Difference } from "./compare.ts";
import { aimAt, dialogsIn, type Doc, Documents, fieldIn, focusIn, type Found, hasStartOf, isAlive } from "./observe.ts";
import type { Replica } from "./open.ts";

export type Result = Readonly<{
  step: number;
  action: string;
  verdict: "same" | "different" | "not-comparable";
  /** Why it is not comparable. */
  reason: string | null;
  differences: readonly Difference[];
}>;

/** What is typed in place of a text, which no recording contains. */
const placeholders: Readonly<Record<string, string>> = {
  email: "somebody@example.invalid", url: "https://example.invalid/", number: "12345", tel: "0123456789", date: "01012000", time: "1200", month: "012000", week: "012000", "datetime-local": "010120001200",
};
/** As long as nothing happens, the focus counts as at rest. The recording waited as long. */
const rest = 300;
const patience = { before: 3000, after: 4000, leaving: 6000 } as const;

const place = ({ url, query }: Address): string => JSON.stringify([url, query]);
const describe = ({ action }: StoredStep): string =>
  action.kind === "click" ? `Click on ${naming(action.target)}` : action.key === "Text" ? "Type text" : `Press ${[...action.modifiers, action.key].join("+")}`;

/** Why a step cannot be repeated as it was, as far as the recording tells. */
function obstacle({ action, after }: StoredStep): string | null {
  if (action.kind === "click") {
    if (!action.target) return "The recording does not know what was clicked.";
    if (action.target.name === null) return "The name of the clicked element was left out.";
    return action.target.role === "RootWebArea" ? "The click was beside all elements." : null;
  }
  if (action.key.length === 1 && "cvx".includes(action.key)) return "The clipboard is not used.";
  return after.kind === "document-left" && (/^F\d/.test(action.key) || action.modifiers.some((m) => m !== "Shift")) ? "This is a command to the browser and not to the page." : null;
}

/** Repeats the recorded steps with real keys and clicks, and compares what happens. */
export async function repeat(replica: Replica, steps: readonly StoredStep[], report: (result: Result) => void = () => undefined): Promise<readonly Result[]> {
  const { page } = replica;
  const documents = new Documents(page.context());
  const results: Result[] = [];
  const calm = () => settled(replica, rest, 5000).catch(() => undefined);

  /** Asks again until there is no difference, or the time is over. */
  const compared = async (doc: Doc, limit: number, look: () => Promise<readonly Difference[]>, least = 0): Promise<readonly Difference[] | "left"> => {
    const began = Date.now();
    for (;;) {
      const found = await look().catch(() => null);
      if (found === null && !(await isAlive(doc))) return "left";
      const passed = Date.now() - began;
      if ((found?.length === 0 && passed >= least) || passed >= limit) return found ?? [{ what: "page", recorded: "readable", replica: "not readable" }];
      await page.waitForTimeout(50);
    }
  };

  /** Waits for the document of a step. Among several, it is the one that has what the step begins with. */
  const documentFor = async (step: StoredStep): Promise<Doc | null> => {
    const began = Date.now();
    for (;;) {
      const found = await documents.at(step.address);
      if (found.length === 1) return found[0]!;
      for (const doc of found) if (await hasStartOf(doc, step).catch(() => false)) return doc;
      if (Date.now() - began > (found.length ? patience.before : patience.leaving)) return found[0] ?? null;
      await page.waitForTimeout(100);
    }
  };

  for (const [i, step] of steps.entries()) {
    const { action, before, after } = step;
    const end = (verdict: Result["verdict"], differences: readonly Difference[] = [], reason: string | null = null): void => {
      const result = { step: i + 1, action: describe(step), verdict, reason, differences };
      results.push(result);
      report(result);
    };
    await calm();
    const doc = await documentFor(step);
    if (!doc) {
      end("different", [{ what: "page", recorded: shown(step.address), replica: page.url() }]);
      continue;
    }
    const here = doc;
    const { mouse, keyboard } = here.frame.page();
    await here.frame.page().bringToFront();
    let from: Found | null = null;
    const early = await compared(here, patience.before, async () => { from = await focusIn(here); return elementDifferences(before, (from as Found | null)?.element ?? null, "focus before"); });
    if (early === "left") {
      end("different", [{ what: "page", recorded: shown(step.address), replica: page.url() }]);
      continue;
    }

    let reason = obstacle(step);
    if (action.kind === "click" && !reason) {
      const aim = await aimAt(here, action.target!);
      if (aim.kind === "missing") {
        end("different", [...early, { what: "clicked element", recorded: `${naming(action.target)}, ${(action.target!.position?.index ?? 0) + 1} of ${action.target!.position?.of ?? 1}`, replica: `${aim.of} of them` }]);
        continue;
      }
      if (aim.kind === "covered") reason = "No point of the clicked element is free.";
      else await mouse.click(aim.x, aim.y, { delay: 50 });
    } else if (action.kind === "key" && action.key === "Text") {
      await keyboard.type(placeholders[await fieldIn(here)] ?? "Example", { delay: 20 });
      reason = "The typed text is not recorded. A placeholder was typed.";
    } else if (action.kind === "key" && !reason) await keyboard.press([...action.modifiers, action.key].join("+"));

    if (after.kind === "document-left") {
      const until = Date.now() + (reason ? 0 : patience.leaving);
      while ((await isAlive(here)) && Date.now() < until) await page.waitForTimeout(50);
      if (reason) end("not-comparable", early, reason);
      else if (await isAlive(here)) end("different", [...early, { what: "page", recorded: "another one opened", replica: "the same one stayed" }]);
      else end(early.length ? "different" : "same", early);
      continue;
    }
    const late = await compared(here, reason ? rest : patience.after, async () => {
      const now = await focusIn(here);
      const same = now !== null && now.id === from?.id;
      const address = here.frame.url();
      return [
        ...elementDifferences(after.element, now?.element ?? null, "focus after"),
        // Where nothing had the focus, before and after, nothing could keep it.
        ...(same === after.sameElement || !(before || after.element) ? [] : [{ what: "focus moved", recorded: after.sameElement ? "no" : "yes", replica: same ? "no" : "yes" }]),
        ...(isExactlyAt(after.address, address) ? [] : [{ what: "address", recorded: shown(after.address), replica: address }]),
        ...dialogDifferences(after.dialogs, await dialogsIn(here)),
      ];
    }, rest);
    if (late === "left") {
      // Without a network, the next page is there before the recording even looked at the focus.
      const next = steps[i + 1];
      if (!next || place(next.address) !== place(after.address)) end("not-comparable", early, reason ?? "The next page came sooner than in the recording.");
      else end("different", [...early, { what: "page", recorded: "the same one stayed", replica: "another one opened" }]);
      continue;
    }
    const differences = [...early, ...late];
    const isOpen = hasOpenName([before, after.element]) || after.dialogs.some((d) => d.name === null);
    if (reason) end("not-comparable", differences, reason);
    else if (differences.length === 0 && isOpen) end("not-comparable", [], "A name was left out of the recording. Everything else is the same.");
    else end(differences.length ? "different" : "same", differences);
  }
  return results;
}
