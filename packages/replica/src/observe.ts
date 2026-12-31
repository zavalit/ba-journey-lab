import type { Address, StoredElement, StoredStep } from "@ba-lab/recorder";
import type { BrowserContext, CDPSession, Frame, Page } from "playwright-core";
import { isAt } from "./address.ts";

/** One document of the page, seen from a world of its own, so that scripts of the page neither notice it nor stand in the way. */
export type Doc = Readonly<{ cdp: CDPSession; contextId: number; frame: Frame }>;
/** An element, and which one it is as long as its document lives. */
export type Found = Readonly<{ id: number; element: StoredElement }>;

// What docs/recorder-protocol.md says about elements.
const stateNames = new Set(["expanded", "pressed", "checked", "selected", "disabled", "modal", "hasPopup", "invalid", "required"]);
const surroundings = new Set([
  "dialog", "alertdialog", "main", "navigation", "banner", "contentinfo", "complementary", "search", "form", "region",
  "group", "radiogroup", "menu", "menubar", "listbox", "tablist", "tabpanel", "toolbar", "table", "grid",
]);
const unreachable = new Set([
  "activeModalDialog", "activeAriaModalDialog", "activeFullscreenElement", "ariaHiddenElement", "ariaHiddenSubtree", "inertElement", "inertSubtree", "notRendered", "notVisible",
]);
/** What a click hits inside of what is meant. */
const parts = new Set(["none", "generic", "StaticText", "InlineTextBox", "LineBreak"]);

type Tree = Readonly<{ frame: Readonly<{ id: string; url: string }>; childFrames?: readonly Tree[] }>;
const flat = ({ frame, childFrames = [] }: Tree): readonly Tree["frame"][] => [frame, ...childFrames.flatMap(flat)];

/** Where a frame is: its number among those of its parent, then that one's, up to the page. */
const placeInPage = "(() => { const at = []; for (let w = window; w !== w.parent; w = w.parent) { let i = 0; while (i < w.parent.length && w.parent[i] !== w) i += 1; at.push(i); } return at.join(); })()";

/** Finds the documents of all tabs. Frames of other sites have a session of their own. */
export class Documents {
  readonly #context: BrowserContext;
  readonly #sessions = new Map<Frame, Promise<CDPSession | null>>();
  constructor(context: BrowserContext) { this.#context = context; }

  /** Tabs can show the same page, and frames can be without an address, so there may be several. */
  async at(address: Address): Promise<readonly Doc[]> {
    const found: Doc[] = [];
    // The tab that was opened last is the one somebody went on in.
    for (const frame of this.#context.pages().toReversed().flatMap((page) => page.frames())) {
      if (!isAt(address, frame.url())) continue;
      try {
        for (let owner: Frame | null = frame; owner; owner = owner.parentFrame()) {
          const cdp = await this.#session(owner);
          if (!cdp) continue;
          const { frameTree } = await cdp.send("Page.getFrameTree");
          const ids = flat(frameTree).filter((f) => f.url === frame.url().split("#")[0]).map((f) => f.id);
          const place = ids.length > 1 ? await frame.evaluate(placeInPage) : null;
          for (const frameId of ids) {
            const { executionContextId: contextId } = await cdp.send("Page.createIsolatedWorld", { frameId, worldName: "ba-lab" });
            if (place !== null && (await cdp.send("Runtime.evaluate", { contextId, returnByValue: true, expression: placeInPage })).result.value !== place) continue;
            found.push({ cdp, contextId, frame });
            break;
          }
          break;
        }
      } catch {
        // The frame went away while it was asked.
      }
    }
    return found;
  }

  async #session(frame: Frame): Promise<CDPSession | null> {
    const known = await this.#sessions.get(frame);
    // A frame that goes to another site moves to another process, and its session ends.
    if (known && (await known.send("Page.getFrameTree").then(() => true, () => false))) return known;
    const page: Page = frame.page();
    const session = this.#context.newCDPSession(frame === page.mainFrame() ? page : frame).catch(() => null);
    this.#sessions.set(frame, session);
    return session;
  }
}

export const isAlive = ({ cdp, contextId }: Doc): Promise<boolean> => cdp.send("Runtime.evaluate", { contextId, expression: "1" }).then(() => true, () => false);

const evaluate = async ({ cdp, contextId }: Doc, expression: string): Promise<string | undefined> => (await cdp.send("Runtime.evaluate", { contextId, expression })).result.objectId;
type AXNode = Awaited<ReturnType<typeof listed>>[number];
const textOf = (value: { value?: unknown } | undefined, otherwise = ""): string => String(value?.value ?? otherwise);

/** Everything of a role, and of a name if one is given, in the order of the document. */
async function listed(doc: Doc, role: string, accessibleName?: string) {
  const objectId = await evaluate(doc, "document");
  const { nodes } = await doc.cdp.send("Accessibility.queryAXTree", { objectId: objectId!, role, ...(accessibleName === undefined ? {} : { accessibleName }) });
  return nodes.filter((n) => !n.ignored);
}

async function read(doc: Doc, objectId: string, meant = false): Promise<Found | null> {
  const { nodes } = await doc.cdp.send("Accessibility.getPartialAXTree", { objectId, fetchRelatives: true });
  const parent = (node: AXNode | undefined): AXNode | undefined => nodes.find((n) => n.nodeId === node?.parentId);
  let node = nodes[0];
  if (node?.ignoredReasons?.some((r) => unreachable.has(r.name))) return null;
  while (meant && node && (node.ignored || parts.has(textOf(node.role, "none")))) node = parent(node);
  if (!node || node.ignored) return null;
  const within = [];
  for (let up = parent(node); up; up = parent(up)) if (!up.ignored && surroundings.has(textOf(up.role))) within.push({ role: textOf(up.role), name: textOf(up.name) });
  const [role, name, id] = [textOf(node.role, "none"), textOf(node.name), node.backendDOMNodeId ?? 0];
  const equals = await listed(doc, role, name);
  const index = equals.findIndex((e) => e.backendDOMNodeId === id);
  return {
    id,
    element: {
      role, name, within, position: index < 0 ? null : { index, of: equals.length },
      states: Object.fromEntries((node.properties ?? []).filter((p) => stateNames.has(p.name)).map((p) => [p.name, p.value.value as string | number | boolean])),
    },
  };
}

/** The focused element of a document, through open shadow roots. */
export async function focusIn(doc: Doc): Promise<Found | null> {
  const objectId = await evaluate(doc, "(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; })()");
  return objectId ? read(doc, objectId) : null;
}
export const dialogsIn = async (doc: Doc) => (await Promise.all(["dialog", "alertdialog"].map((role) => listed(doc, role)))).flat().map((n) => ({ role: textOf(n.role), name: textOf(n.name) }));

/** Whether a document has what a step begins with: the clicked element, or else the one with the focus. */
export async function hasStartOf(doc: Doc, { action, before }: Pick<StoredStep, "action" | "before">): Promise<boolean> {
  if (action.kind === "click" && action.target && action.target.name !== null) return (await listed(doc, action.target.role, action.target.name)).length > 0;
  const focused = (await focusIn(doc))?.element ?? null;
  return focused?.role === before?.role && (focused?.name === before?.name || before?.name === null);
}

/** What kind of text the focused field takes. */
export async function fieldIn({ cdp, contextId }: Doc): Promise<string> {
  const { result } = await cdp.send("Runtime.evaluate", { contextId, returnByValue: true, expression: "(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a instanceof HTMLInputElement ? a.type : 'text'; })()" });
  return String(result.value);
}

export type Aim = Readonly<{ kind: "point"; x: number; y: number } | { kind: "missing"; of: number } | { kind: "covered" }>;

/** Where to click so that the recorded element is what a person would have meant. */
export async function aimAt(doc: Doc, { role, name, position }: StoredElement): Promise<Aim> {
  const { cdp, contextId, frame } = doc;
  const equals = await listed(doc, role, name!);
  const id = equals[position?.index ?? 0]?.backendDOMNodeId;
  if (id === undefined) return { kind: "missing", of: equals.length };
  await cdp.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: id }).catch(() => undefined);
  const { object } = await cdp.send("DOM.resolveNode", { backendNodeId: id, executionContextId: contextId });
  const { result } = await cdp.send("Runtime.callFunctionOn", {
    objectId: object.objectId!, returnByValue: true,
    functionDeclaration: `function () { return [...this.getClientRects()].flatMap(({ x, y, width, height }) =>
      [[.5, .5], [.25, .5], [.75, .5], [.1, .5], [.9, .5], [.5, .1], [.5, .9]].map(([a, b]) => [x + a * width, y + b * height])).filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight); }`,
  });
  for (const [x, y] of (result.value as [number, number][]).slice(0, 70)) {
    const hit = await evaluate(doc, `(() => { let e = document.elementFromPoint(${x}, ${y}); for (let i; (i = e?.shadowRoot?.elementFromPoint(${x}, ${y})) && i !== e;) e = i; return e; })()`);
    if (!hit || (await read(doc, hit, true))?.id !== id) continue;
    const corner = await cornerOf(frame);
    return { kind: "point", x: x + corner.x, y: y + corner.y };
  }
  return { kind: "covered" };
}

/** Where the content of a frame begins in the window. */
async function cornerOf(frame: Frame): Promise<Readonly<{ x: number; y: number }>> {
  if (!frame.parentFrame()) return { x: 0, y: 0 };
  const element = await frame.frameElement();
  const [box, inset] = [await element.boundingBox(), await element.evaluate((e) => { const s = getComputedStyle(e as Element); return { x: (e as Element).clientLeft + parseFloat(s.paddingLeft), y: (e as Element).clientTop + parseFloat(s.paddingTop) }; })];
  return { x: (box?.x ?? 0) + inset.x, y: (box?.y ?? 0) + inset.y };
}
