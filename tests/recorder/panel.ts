import { extensionId } from "@ba-lab/recorder";
import type { BrowserContext, CDPSession, Page } from "@playwright/test";
import { expect } from "@playwright/test";

export const panelUrl = `chrome-extension://${extensionId}/sidepanel.html`;

/** The side panel as a person sees it. Playwright does not list it as a page, so it is reached through the browser. */
export class Panel {
  readonly #browser: CDPSession;
  readonly #sessionId: string;
  readonly #waiting = new Map<number, { resolve(result: any): void; reject(error: Error): void }>();
  #count = 0;
  private constructor(browser: CDPSession, sessionId: string) {
    this.#browser = browser;
    this.#sessionId = sessionId;
    browser.on("Target.receivedMessageFromTarget", ({ sessionId: from, message }) => {
      const { id, result, error } = JSON.parse(message) as { id?: number; result?: unknown; error?: { message: string } };
      const waiting = from === sessionId && id !== undefined ? this.#waiting.get(id) : undefined;
      if (!waiting) return;
      this.#waiting.delete(id!);
      if (error) waiting.reject(new Error(error.message));
      else waiting.resolve(result);
    });
  }

  /** Opens it in the window of `page`. Chrome wants a gesture for that, which only the DevTools protocol can stand in for. */
  static async open(context: BrowserContext, page: Page): Promise<Panel> {
    const helper = await context.newPage();
    await helper.goto(panelUrl);
    const browser = await context.browser()!.newBrowserCDPSession();
    const others = new Set((await browser.send("Target.getTargets")).targetInfos.map((t) => t.targetId));
    const cdp = await context.newCDPSession(helper);
    const { exceptionDetails } = await cdp.send("Runtime.evaluate", {
      userGesture: true, awaitPromise: true,
      expression: `chrome.tabs.query({}).then((tabs) => chrome.sidePanel.open({ windowId: tabs.find((t) => t.incognito && t.url === ${JSON.stringify(page.url())}).windowId }))`,
    });
    if (exceptionDetails) throw new Error(`The side panel did not open: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    let targetId: string | undefined;
    await expect.poll(async () => {
      targetId = (await browser.send("Target.getTargets")).targetInfos.find((t) => t.url === panelUrl && !others.has(t.targetId))?.targetId;
      return targetId;
    }).toBeDefined();
    await helper.close();
    const { sessionId } = await browser.send("Target.attachToTarget", { targetId: targetId!, flatten: false });
    return new Panel(browser, sessionId);
  }

  async #send(method: string, params: object): Promise<any> {
    const id = ++this.#count;
    const answer = new Promise<any>((resolve, reject) => this.#waiting.set(id, { resolve, reject }));
    await this.#browser.send("Target.sendMessageToTarget", { sessionId: this.#sessionId, message: JSON.stringify({ id, method, params }) });
    return answer;
  }
  async #evaluate(expression: string): Promise<any> {
    return (await this.#send("Runtime.evaluate", { expression, returnByValue: true })).result.value;
  }

  text = (): Promise<string> => this.#evaluate("document.body.innerText");
  shows = (text: string | RegExp, timeout = 20_000): Promise<void> => expect.poll(this.text, { timeout }).toMatch(text);

  /** Clicks a button or a choice, with the mouse. `within` is the question it belongs to. */
  async click(label: string, within = ""): Promise<void> {
    let point: { x: number; y: number } | null = null;
    // The panel slides in, and its content moves. A person waits for that too.
    await expect.poll(async () => {
      const before = JSON.stringify(point);
      point = await this.#evaluate(`(() => {
        const scope = ${JSON.stringify(within)} ? [...document.querySelectorAll("fieldset")].find((f) => f.querySelector("legend").innerText === ${JSON.stringify(within)}) : document;
        const found = [...(scope?.querySelectorAll("button:enabled, label, summary") ?? [])].find((e) => e.innerText.trim().startsWith(${JSON.stringify(label)}));
        if (!found) return null;
        found.scrollIntoView({ block: "center" });
        const { x, y, width, height } = found.getBoundingClientRect();
        return width && { x: x + Math.min(width / 2, 60), y: y + height / 2 };
      })()`);
      return point !== null && JSON.stringify(point) === before;
    }, { message: `${label} in the side panel`, intervals: [100] }).toBe(true);
    for (const type of ["mousePressed", "mouseReleased"]) await this.#send("Input.dispatchMouseEvent", { type, ...point!, button: "left", clickCount: 1 });
  }
}
