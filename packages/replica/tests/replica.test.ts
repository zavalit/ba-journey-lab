import assert from "node:assert/strict";
import { test } from "node:test";
import type { StoredElement } from "@ba-lab/recorder";
import { isAt, isExactlyAt, openable, shown } from "../src/address.ts";
import { dialogDifferences, elementDifferences, hasOpenName } from "../src/compare.ts";
import { type Report, toMarkdown } from "../src/report.ts";

test("an address opens and compares with what was left open", () => {
  const address = { url: "https://sample.invalid/list", query: [["q", null], ["page", "2"]], hash: null } as const;
  assert.equal(openable(address), "https://sample.invalid/list?q=&page=2");
  assert.equal(shown(address), "https://sample.invalid/list?q=…&page=2#…");
  assert.ok(isExactlyAt(address, "https://sample.invalid/list?page=2&q=anything#there"));
  assert.ok(!isAt(address, "https://sample.invalid/list?page=3&q=anything"));
  const plain = { url: "https://sample.invalid/", query: [], hash: "Größe" };
  assert.equal(openable(plain), "https://sample.invalid/#Gr%C3%B6%C3%9Fe");
  assert.ok(isExactlyAt(plain, openable(plain)));
  assert.ok(isAt(plain, "https://sample.invalid/") && !isExactlyAt(plain, "https://sample.invalid/"));
  assert.ok(isAt({ url: "about:", query: [], hash: "" }, "about:srcdoc"));
});

const element = (more: Partial<StoredElement> = {}): StoredElement => ({ role: "button", name: "Open", states: { expanded: false }, within: [{ role: "main", name: "" }], position: { index: 0, of: 2 }, ...more });

test("elements are compared by name first, then by state, surroundings and position", () => {
  const what = (a: StoredElement | null, b: StoredElement | null) => elementDifferences(a, b, "focus").map((d) => [d.what, d.recorded, d.replica]);
  assert.deepEqual(what(element(), element()), []);
  assert.deepEqual(what(null, null), []);
  assert.deepEqual(what(element(), null), [["focus", 'button "Open"', "nothing"]]);
  assert.deepEqual(what(element(), element({ name: "Close", states: {} })), [["focus", 'button "Open"', 'button "Close"']]);
  assert.deepEqual(what(element(), element({ states: { expanded: true }, within: [], position: { index: 1, of: 2 } })), [
    ["focus, expanded", "false", "true"], ["focus, surroundings", "main (no name)", "nothing"], ["focus, position", "1 of 2", "2 of 2"],
  ]);
  const open = element({ name: null });
  assert.deepEqual(what(open, element({ position: null })), []);
  assert.deepEqual([hasOpenName([open]), hasOpenName([element(), null]), hasOpenName([element({ within: [{ role: "region", name: null }] })])], [true, false, true]);
  assert.deepEqual(dialogDifferences([], [{ role: "dialog", name: "More" }]), [{ what: "open dialogs", recorded: "nothing", replica: 'dialog "More"' }]);
});

test("a report names the first difference and stays a table whatever a page contains", () => {
  const report: Report = {
    schema: "ba-lab/replica-report@1", recording: "one", page: "https://sample.invalid/", checkedAt: "2026-12-31T10:00:00.000Z", browser: "Chromium 1", steps: { same: 1, different: 1, notComparable: 0 },
    results: [
      { step: 1, action: "Press Tab", verdict: "same", reason: null, differences: [] },
      { step: 2, action: 'Click on button "a | b\n<c>"', verdict: "different", reason: null, differences: [{ what: "address", recorded: "x", replica: "y" }] },
    ], unanswered: [], errors: [], leftOut: [], altered: 0,
  };
  const text = toMarkdown(report);
  assert.match(text, /The first difference is at step 2\./);
  assert.match(text, /\| 2 \| Click on button "a \\\| b &lt;c>" \| \*\*different\*\* \| address: x → y \|/);
});
