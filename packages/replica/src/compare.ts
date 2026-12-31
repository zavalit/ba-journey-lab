import type { Named, StoredElement } from "@ba-lab/recorder";

export type Difference = Readonly<{ what: string; recorded: string; replica: string }>;

const nothing = "nothing";
const quoted = (name: string | null): string => (name === null ? "(left out)" : name === "" ? "(no name)" : `"${name}"`);
export const naming = (e: Named | null): string => (e ? `${e.role} ${quoted(e.name)}` : nothing);
const listing = (all: readonly Named[]): string => all.map(naming).join(" < ") || nothing;

/** A name that was left out fits any. */
const sameName = (recorded: string | null, replica: string | null): boolean => recorded === null || recorded === replica;
const sameNamed = (a: Named, b: Named): boolean => a.role === b.role && sameName(a.name, b.name);
const sameList = (a: readonly Named[], b: readonly Named[]): boolean => a.length === b.length && a.every((x, i) => sameNamed(x, b[i]!));

/** How an element differs from the recorded one, from what matters most to what matters least. */
export function elementDifferences(recorded: StoredElement | null, replica: StoredElement | null, where: string): readonly Difference[] {
  if (recorded === null && replica === null) return [];
  if (recorded === null || replica === null || !sameNamed(recorded, replica)) return [{ what: where, recorded: naming(recorded), replica: naming(replica) }];
  const states = [...new Set([...Object.keys(recorded.states), ...Object.keys(replica.states)])].filter((s) => recorded.states[s] !== replica.states[s]);
  const place = (e: StoredElement) => (e.position ? `${e.position.index + 1} of ${e.position.of}` : "not listed");
  return [
    ...states.map((s) => ({ what: `${where}, ${s}`, recorded: String(recorded.states[s] ?? "not set"), replica: String(replica.states[s] ?? "not set") })),
    ...(sameList(recorded.within, replica.within) ? [] : [{ what: `${where}, surroundings`, recorded: listing(recorded.within), replica: listing(replica.within) }]),
    // Without its name, nobody knows among which elements it was counted.
    ...(recorded.name === null || place(recorded) === place(replica) ? [] : [{ what: `${where}, position`, recorded: place(recorded), replica: place(replica) }]),
  ];
}

export function dialogDifferences(recorded: readonly Named[], replica: readonly Named[]): readonly Difference[] {
  const list = (all: readonly Named[]) => all.map(naming).join(", ") || nothing;
  return sameList(recorded, replica) ? [] : [{ what: "open dialogs", recorded: list(recorded), replica: list(replica) }];
}

/** Whether a name is missing that would have been compared. */
export const hasOpenName = (elements: readonly (StoredElement | null)[]): boolean => elements.some((e) => e !== null && [e, ...e.within].some((n) => n.name === null));
