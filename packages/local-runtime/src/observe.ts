import type { Page } from "playwright-core";

export type Focus = Readonly<{ role: string; name: string; states: Readonly<Record<string, unknown>>; element: string }>;

/** The focused element as the browser computes it for assistive technology, through shadow roots. */
export async function observeFocus(page: Page): Promise<Focus> {
  const handle = await page.evaluateHandle(() => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active ?? document.body;
  });
  const element = await handle.evaluate((e) => e.tagName.toLowerCase() + (e.id ? `#${e.id}` : ""));
  const cdp = await page.context().newCDPSession(page);
  try {
    // The DevTools protocol has no direct route from a Playwright handle, so the element is found again the same way.
    const { result } = await cdp.send("Runtime.evaluate", {
      expression: "(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a ?? document.body; })()",
    });
    const { nodes } = await cdp.send("Accessibility.getPartialAXTree", { objectId: result.objectId!, fetchRelatives: false });
    const node = nodes[0];
    const kept = new Set(["expanded", "pressed", "checked", "selected", "disabled", "modal", "hasPopup", "invalid", "required"]);
    return {
      element,
      role: String(node?.role?.value ?? "none"),
      name: String(node?.name?.value ?? ""),
      states: Object.fromEntries((node?.properties ?? []).filter((p) => kept.has(p.name)).map((p) => [p.name, p.value.value])),
    };
  } finally {
    await cdp.detach();
    await handle.dispose();
  }
}
