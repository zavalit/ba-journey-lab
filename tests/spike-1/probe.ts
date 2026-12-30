import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { captureOf, openSession, settled, type Experience, type Session, type Zoom } from "@ba-lab/local-runtime";
import type { TestInfo } from "@playwright/test";
import type { CDPSession, Locator, Page } from "playwright-core";

/** A reduced viewport and real page zoom are different settings, so each has a name of its own in the records. */
export type Setting = Readonly<{ name: string; viewport?: Readonly<{ width: number; height: number }>; zoom?: Zoom }>;
export const settings = {
  baseline: { name: "viewport 1120x861" },
  narrow: { name: "viewport 320x861", viewport: { width: 320, height: 861 } },
  zoom200: { name: "zoom 200 % in a 1280x1024 window", zoom: { factor: 2, window: { width: 1280, height: 1024 } } },
  zoom400: { name: "zoom 400 % in a 1280x1024 window", zoom: { factor: 4, window: { width: 1280, height: 1024 } } },
} satisfies Record<string, Setting>;

export async function begin(experience: Experience, fixture: string, setting: Setting = settings.baseline): Promise<Session> {
  const x = setting.viewport ? { ...experience, browser: { ...experience.browser, viewport: setting.viewport } } : experience;
  const session = await openSession(x, captureOf(x), x.fixtures[fixture]!(), { headless: true, ...(setting.zoom ? { zoom: setting.zoom } : {}) });
  await settled(session);
  return session;
}

/** What has the focus, as the browser computes it. This is not what a screen reader says. */
export type Stop = Readonly<{
  /** Number given to this very element when it was first seen in this session. Equal numbers mean the same element. */
  id: number;
  role: string; name: string; description: string; states: Readonly<Record<string, unknown>>; element: string;
  /** What is rendered as text inside the element, to compare with its name. */
  text: string;
  /** Enclosing groups from the inside out: fieldset legends, dialogs, landmarks. */
  within: readonly string[];
  /** The option a composite widget points to while it keeps the focus itself. */
  active: string | null;
  indicator: string; box: readonly [x: number, y: number, width: number, height: number]; inView: boolean;
  /** Share of five sample points where something else lies on top of the element. */
  covered: string;
}>;

const findActive = `(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a ?? document.body; })()`;

/** Runs in the page with the element as `this`. Reads only. */
function inspect(this: Element) {
  const parent = (n: Node): Node | null => n.parentNode ?? (n instanceof ShadowRoot ? n.host : null);
  const clean = (t: string | null | undefined) => (t ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const within: string[] = [];
  for (let n = parent(this); n; n = parent(n)) {
    if (!(n instanceof Element)) continue;
    const role = n.getAttribute("role");
    const label = clean(n.getAttribute("aria-label") ?? (n.getAttribute("aria-labelledby") && (n.getRootNode() as Document).getElementById(n.getAttribute("aria-labelledby")!)?.textContent));
    if (n.localName === "fieldset") within.push(`group: ${clean(n.querySelector("legend")?.textContent)}`);
    else if (role === "dialog" || n.localName === "dialog") within.push(`dialog: ${label}`);
    else if (/^(main|nav|header|footer|aside|form)$/.test(n.localName)) within.push(label ? `${n.localName}: ${label}` : n.localName);
  }
  const root = this.getRootNode() as Document | ShadowRoot;
  const pointed = this.getAttribute("aria-activedescendant");
  const style = getComputedStyle(this);
  const r = this.getBoundingClientRect();
  const deep = (x: number, y: number) => { let e = document.elementFromPoint(x, y); while (e?.shadowRoot?.elementFromPoint(x, y) && e.shadowRoot.elementFromPoint(x, y) !== e) e = e.shadowRoot.elementFromPoint(x, y); return e; };
  const related = (e: Element | null) => { for (let n: Node | null = e; n; n = parent(n)) if (n === this) return true; for (let n: Node | null = this; n; n = parent(n)) if (n === e) return true; return !!e && !!(e as HTMLLabelElement).control && (e as HTMLLabelElement).control === this; };
  const points = [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]].map(([x, y]) => deep(r.left + r.width * x!, r.top + r.height * y!));
  const inView = r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  const over = points.find((p) => p && !related(p));
  return {
    element: this.localName + (this.id ? `#${this.id}` : ""), text: clean((this as HTMLElement).innerText), within, active: pointed ? clean(root.getElementById(pointed)?.textContent) || `(missing: ${pointed})` : null,
    indicator: [style.outlineStyle !== "none" && style.outlineWidth !== "0px" ? `outline ${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor}` : "", style.boxShadow !== "none" ? `shadow ${style.boxShadow}` : ""].filter(Boolean).join("; ") || "none on the element itself",
    box: [r.x, r.y, r.width, r.height].map(Math.round) as [number, number, number, number], inView,
    covered: inView ? `${points.filter((p) => p && !related(p)).length}/5${over ? ` by ${over.localName}${over.id ? `#${over.id}` : ""}` : ""}` : "outside the view",
  };
}

type Kind = "tab" | "shiftTab" | "arrow" | "activate" | "escape" | "other";
const kindOf = (key: string): Kind =>
  key === "Tab" ? "tab" : key === "Shift+Tab" ? "shiftTab" : key.startsWith("Arrow") ? "arrow" : key === "Enter" || key === "Space" ? "activate" : key === "Escape" ? "escape" : "other";
export type Effort = Readonly<Partial<Record<Kind | "text", number>>>;

/** Real key presses with a count, and observation of the focus between them. Nothing here moves the focus on its own. */
export class Hand {
  readonly page: Page;
  readonly #cdp: CDPSession;
  readonly #ids = new Map<number, number>();
  #effort: Partial<Record<Kind | "text", number>> = {};
  private constructor(page: Page, cdp: CDPSession) { this.page = page; this.#cdp = cdp; }
  static async on({ page }: Pick<Session, "page">): Promise<Hand> { return new Hand(page, await page.context().newCDPSession(page)); }

  /** Counts from here. Returns what was counted before. */
  count(): Effort { const before = this.#effort; this.#effort = {}; return before; }

  /** The element with the focus. */
  async see(): Promise<Stop> {
    const { node, ...seen } = await this.#read(findActive);
    if (!this.#ids.has(node)) this.#ids.set(node, this.#ids.size + 1);
    return { id: this.#ids.get(node)!, ...seen };
  }
  /** Any element, read in the same way as the focus. Everything that states a name takes it from here, so that records and pictures cannot differ in method. */
  async look(at: Locator): Promise<Omit<Stop, "id">> {
    await at.evaluate((e) => { (globalThis as unknown as { labLook?: Element }).labLook = e; });
    const { node: _, ...seen } = await this.#read("labLook");
    await this.page.evaluate(() => { delete (globalThis as unknown as { labLook?: Element }).labLook; });
    return seen;
  }
  async #read(expression: string): Promise<Omit<Stop, "id"> & { node: number }> {
    const { result } = await this.#cdp.send("Runtime.evaluate", { expression });
    const objectId = result.objectId!;
    const [{ node }, { nodes }, { result: seen }] = await Promise.all([
      this.#cdp.send("DOM.describeNode", { objectId }),
      this.#cdp.send("Accessibility.getPartialAXTree", { objectId, fetchRelatives: false }),
      this.#cdp.send("Runtime.callFunctionOn", { objectId, functionDeclaration: inspect.toString(), returnByValue: true }),
    ]);
    await this.#cdp.send("Runtime.releaseObject", { objectId });
    const ax = nodes[0];
    const kept = new Set(["expanded", "pressed", "checked", "selected", "disabled", "modal", "hasPopup", "invalid", "required"]);
    return {
      node: node.backendNodeId, role: String(ax?.role?.value ?? "none"), name: String(ax?.name?.value ?? ""), description: String(ax?.description?.value ?? ""),
      states: Object.fromEntries((ax?.properties ?? []).filter((p) => kept.has(p.name)).map((p) => [p.name, p.value.value])),
      ...(seen.value as Omit<Stop, "id" | "role" | "name" | "description" | "states">),
    };
  }

  /** Name and description of every group in the accessibility tree, for example of a fieldset. */
  async groups(): Promise<{ name: string; description: string }[]> {
    const { result } = await this.#cdp.send("Runtime.evaluate", { expression: "document" });
    const { nodes } = await this.#cdp.send("Accessibility.queryAXTree", { objectId: result.objectId!, role: "group" });
    return nodes.filter((n) => !n.ignored && n.name?.value).map((n) => ({ name: String(n.name!.value), description: String(n.description?.value ?? "") }));
  }

  /** `after` is a bounded time for the page to react, for example to a dialog that fades. */
  async press(key: string, after = 30): Promise<Stop> {
    const kind = kindOf(key);
    this.#effort[kind] = (this.#effort[kind] ?? 0) + 1;
    await this.page.keyboard.press(key);
    await this.page.waitForTimeout(after);
    return this.see();
  }
  async type(text: string, after = 30): Promise<Stop> {
    this.#effort.text = (this.#effort.text ?? 0) + text.length;
    await this.page.keyboard.type(text, { delay: 20 });
    await this.page.waitForTimeout(after);
    return this.see();
  }
  /** Waits until the page has stopped scrolling, at most 1.5 seconds, and looks again. */
  async steady(): Promise<Stop> {
    let last = await this.see();
    for (let i = 0; i < 15; i++) {
      await this.page.waitForTimeout(100);
      const now = await this.see();
      if (now.id === last.id && now.box.join() === last.box.join()) return now;
      last = now;
    }
    return last;
  }
  /** One key a number of times. Positions are read only once the page stands still. */
  async walk(key: string, times: number): Promise<Stop[]> {
    const stops: Stop[] = [];
    for (let i = 0; i < times; i++) { await this.press(key); stops.push(await this.steady()); }
    return stops;
  }
  /** Like `until`, for a place the probe has to be in before it can observe anything. Not getting there ends the probe instead of leaving a record of something else. */
  async reach(found: (s: Stop) => boolean, key = "Tab", limit = 80): Promise<{ stops: Stop[]; reached: Stop }> {
    const { stops, reached } = await this.until(found, key, limit);
    if (!reached) throw new Error(`Precondition: not reached with ${limit} x ${key}. Last stop: ${stops.at(-1) ? brief(stops.at(-1)!) : "none"}`);
    return { stops, reached };
  }
  /** Presses one key until the wanted element has the focus. Whether it is reached is part of the observation, so null is a result. */
  async until(found: (s: Stop) => boolean, key = "Tab", limit = 80): Promise<{ stops: Stop[]; reached: Stop | null }> {
    const stops: Stop[] = [];
    while (stops.length < limit) {
      const stop = await this.press(key);
      stops.push(stop);
      if (found(stop)) return { stops, reached: stop };
    }
    return { stops, reached: null };
  }
}

/** Ends a probe whose starting condition does not hold. */
export function precondition(holds: boolean, what: string): asserts holds { if (!holds) throw new Error(`Precondition: ${what}`); }

/** Short form of a stop for long paths. */
export const brief = (s: Stop): string => `#${s.id} ${s.role} "${s.name}"${s.within.length ? ` in ${s.within[0]}` : ""}`;

/** Texts that appear in live regions from now on, in order. The page is watched, not changed. */
export async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const heard: string[] = [];
    (globalThis as unknown as { labHeard: string[] }).labHeard = heard;
    const region = (n: Node | null): Element | null => { for (; n; n = n.parentNode) if (n instanceof Element && (n.matches("[role=alert],[role=status],[role=log]") || /^(polite|assertive)$/.test(n.getAttribute("aria-live") ?? ""))) return n; return null; };
    const note = (kind: string, e: Element) => { const t = (e.textContent ?? "").replace(/\s+/g, " ").trim(); const line = `${kind}: ${t || e.getAttribute("aria-label") || ""}`; if (t || e.getAttribute("aria-label")) if (heard.at(-1) !== line) heard.push(line); };
    new MutationObserver((all) => {
      for (const m of all) {
        const r = region(m.target);
        if (r) note(r.getAttribute("role") ?? r.getAttribute("aria-live")!, r);
        else for (const n of m.addedNodes) if (n instanceof Element) for (const e of [n, ...n.querySelectorAll("[role=alert],[role=status],[aria-live]")]) if (region(e) === e) note(e.getAttribute("role") ?? e.getAttribute("aria-live")!, e);
      }
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  return () => page.evaluate(() => (globalThis as unknown as { labHeard: string[] }).labHeard);
}

/** Ways past repeated content: links inside the page, headings and landmarks that are exposed, in document order. */
export const bypass = (page: Page) =>
  page.evaluate(() => {
    const found = { inPageLinks: [] as string[], headings: [] as string[], landmarks: [] as string[] };
    const clean = (t: string | null) => (t ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
    const exposed = (e: Element) => { for (let n: Node | null = e; n; n = n.parentNode ?? (n instanceof ShadowRoot ? n.host : null)) if (n instanceof Element && (n.getAttribute("aria-hidden") === "true" || (n as HTMLElement).inert)) return false; return e.checkVisibility({ visibilityProperty: true }); };
    const visit = (node: Element) => {
      if (exposed(node)) {
        const role = node.getAttribute("role");
        if (node.localName === "a" && /#/.test(node.getAttribute("href") ?? "") && (node as HTMLAnchorElement).pathname === location.pathname) found.inPageLinks.push(`${clean(node.textContent)} -> ${(node as HTMLAnchorElement).hash}`);
        if (/^h[1-6]$/.test(node.localName) || role === "heading") found.headings.push(`${node.localName} ${clean(node.textContent)}`);
        if (/^(main|nav)$/.test(node.localName) || /^(main|navigation|banner|contentinfo|search)$/.test(role ?? "")) found.landmarks.push(`${role ?? node.localName} ${node.getAttribute("aria-label") ?? ""}`.trim());
      }
      if (node.shadowRoot) for (const c of node.shadowRoot.querySelectorAll(":scope > *")) visit(c);
      const children = Object.getOwnPropertyDescriptor(Element.prototype, "children")!.get!.call(node) as HTMLCollection;
      for (const c of children) visit(c);
    };
    visit(document.documentElement);
    return found;
  });

/** Where a link to #main leads, and what the target contains. */
export const skipTarget = (page: Page) =>
  page.evaluate(() => {
    const target = document.getElementById("main");
    if (!target) return null;
    const up = (n: Node): Node | null => n.parentNode ?? (n instanceof ShadowRoot ? n.host : null);
    let header: Element | null = null;
    const visit = (root: Document | ShadowRoot | Element) => { for (const e of root.querySelectorAll("*")) { if (e.localName === "bahf-header") header ??= e; if (e.shadowRoot) visit(e.shadowRoot); } };
    visit(document);
    let inside = false;
    for (let n: Node | null = header; n; n = up(n)) if (n === target) inside = true;
    return { target: `${target.localName}#main`, headerInsideTarget: inside, headerParent: (header as Element | null)?.parentElement?.localName ?? null, position: header ? (target.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING ? "header after or inside the target" : "header before the target") : null, targetTop: Math.round(target.getBoundingClientRect().top + scrollY) };
  });

/** Horizontal overflow of the page and the elements that cause it. */
export const overflow = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const wide: string[] = [];
    const visit = (root: Document | ShadowRoot) => {
      for (const e of root.querySelectorAll("*")) {
        if (e.shadowRoot) visit(e.shadowRoot);
        const r = e.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.right > width + 1 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) wide.push(`${e.localName}${e.id ? `#${e.id}` : ""}${typeof e.className === "string" && e.className ? `.${e.className.trim().split(/\s+/)[0]}` : ""} to ${Math.round(r.right)}`);
      }
    };
    visit(document);
    return { css: `${innerWidth}x${innerHeight}`, dpr: devicePixelRatio, clientWidth: width, scrollWidth: document.documentElement.scrollWidth, beyondRightEdge: wide.length, examples: wide.slice(0, 12) };
  });

/** A picture for review by eye. It stays in .private and is taken in the first run only. */
export async function picture(page: Page, info: TestInfo, name: string, fullPage = false): Promise<void> {
  if (info.repeatEachIndex !== 0) return;
  const directory = path.join(process.env["BA_LAB_INVESTIGATION"]!, "screens");
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${name}.png`);
  if (page.viewportSize()) { await page.screenshot({ path: file, fullPage }); return; }
  // With real zoom the page has no emulated viewport, and Playwright would cut the picture at the zoomed size.
  const cdp = await page.context().newCDPSession(page);
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(file, Buffer.from(data, "base64"));
  await cdp.detach();
}
