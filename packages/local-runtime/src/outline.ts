import type { Page } from "playwright-core";

/** One structural element in document order, through shadow roots. */
export type OutlineItem = Readonly<{ kind: "component" | "heading" | "landmark" | "control"; tag: string; within: string; text: string | null }>;

/** Runs in the page. Walks either the live document or an inert parsed one. */
function collect(html: string | null): OutlineItem[] {
  const root = html === null ? document : (Document as unknown as { parseHTMLUnsafe(h: string): Document }).parseHTMLUnsafe(html);
  // Stencil overrides `children` and `textContent` on its hosts to hide what it rendered, so the native getters are used.
  const native = <T>(prototype: object, name: string) => {
    const get = Object.getOwnPropertyDescriptor(prototype, name)!.get!;
    return (node: Node): T => get.call(node) as T;
  };
  const text = native<string | null>(Node.prototype, "textContent");
  const childrenOf = { 1: native<HTMLCollection>(Element.prototype, "children"), 9: native<HTMLCollection>(Document.prototype, "children"), 11: native<HTMLCollection>(DocumentFragment.prototype, "children") };
  const items: OutlineItem[] = [];
  const visit = (node: Element | Document | ShadowRoot, within: string): void => {
    for (const child of childrenOf[node.nodeType as 1 | 9 | 11](node)) {
      const tag = child.localName;
      if (tag === "script" || tag === "style" || tag === "template") continue;
      const role = child.getAttribute("role");
      const label = () => (child.getAttribute("aria-label") ?? text(child) ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
      let inside = within;
      if (tag.includes("-")) {
        items.push({ kind: "component", tag, within, text: null });
        inside = tag;
      } else if (/^h[1-6]$/.test(tag) || role === "heading") items.push({ kind: "heading", tag, within, text: label() });
      else if (/^(main|nav|header|footer|aside|section|form|dialog)$/.test(tag) || /^(navigation|main|banner|contentinfo|dialog|region|search)$/.test(role ?? ""))
        items.push({ kind: "landmark", tag: role ? `${tag}[${role}]` : tag, within, text: child.getAttribute("aria-label") });
      else if (/^(a|button|input|select|textarea|summary)$/.test(tag)) items.push({ kind: "control", tag, within, text: label() });
      visit(child, inside);
      if (child.shadowRoot) visit(child.shadowRoot, inside);
    }
  };
  visit(root, "document");
  return items;
}

export const outlineOfPage = (page: Page): Promise<OutlineItem[]> => page.evaluate(collect, null);
/** The markup is parsed into a document without a window: scripts in it cannot run and nothing is loaded. */
export const outlineOfMarkup = (page: Page, html: string): Promise<OutlineItem[]> => page.evaluate(collect, html);

const hidden = "[text not in BA code]";
/** Keeps a text only when the captured frontend files contain it, so that no recorded personal value can pass. */
export const publicTextOnly = (items: readonly OutlineItem[], source: string): OutlineItem[] =>
  items.map((i) => ({ ...i, text: i.text === null || i.text === "" ? i.text : source.includes(i.text) ? i.text : hidden }));

const key = (i: OutlineItem): string => `${i.kind} ${i.tag} in ${i.within}${i.text ? `: ${i.text}` : ""}`;

export type Comparison = Readonly<{ same: number; onlyReference: readonly string[]; onlyLocal: readonly string[]; order: "same" | "different" }>;
/** Counts each item, then checks that the items both sides share come in the same order. */
export function compareOutlines(reference: readonly OutlineItem[], local: readonly OutlineItem[]): Comparison {
  const count = (items: readonly OutlineItem[]) => items.reduce((m, i) => m.set(key(i), (m.get(key(i)) ?? 0) + 1), new Map<string, number>());
  const [r, l] = [count(reference), count(local)];
  const surplus = (a: Map<string, number>, b: Map<string, number>) =>
    [...a].flatMap(([k, n]) => (n > (b.get(k) ?? 0) ? [n - (b.get(k) ?? 0) > 1 ? `${n - (b.get(k) ?? 0)} x ${k}` : k] : []));
  const unique = (items: readonly OutlineItem[]) => items.map(key).filter((k) => r.get(k) === 1 && l.get(k) === 1);
  return {
    same: [...r].reduce((n, [k, c]) => n + Math.min(c, l.get(k) ?? 0), 0),
    onlyReference: surplus(r, l), onlyLocal: surplus(l, r),
    order: unique(reference).join("\n") === unique(local).join("\n") ? "same" : "different",
  };
}
