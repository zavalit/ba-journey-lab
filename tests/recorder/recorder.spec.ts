import { observeFocus } from "@ba-lab/local-runtime";
import { extensionId } from "@ba-lab/recorder";
import { expect, type Page, test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { type File, sha256, site } from "./site.ts";
import { type Arrived, hasExtension, withRecorder } from "./support.ts";

test.skip(!hasExtension, "missing-input: no built extension in .private/extension");

const page = (body: string): File => ({ body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>Recorder sample</title>${body}</html>` });
const at = (arrived: Arrived | null, url: string) => arrived!.resources.filter((r) => r.request.url === url);

test("the page is recorded as a new visitor sees it, with the cookies it cannot see itself", async () => {
  const visits = site({
    "https://visits.invalid/": { ...page(`<h1></h1><script>
document.querySelector("h1").textContent = "Visit " + (localStorage.visits = +(localStorage.visits ?? 0) + 1) + " " + (sessionStorage.visits = +(sessionStorage.visits ?? 0) + 1);
fetch("/data").then((r) => r.text()).then((t) => { document.title = t; });</script>`), headers: { "set-cookie": "sid=fictional; Path=/; HttpOnly" } },
    "https://visits.invalid/data": { body: "loaded", type: "text/plain" },
  });
  await withRecorder(visits, async (lab) => {
    expect(new URL(lab.worker.url()).host).toBe(extensionId);
    await lab.page.reload();
    await expect(lab.page.locator("h1")).toHaveText("Visit 2 2");
    await lab.record();
    await expect(lab.page.locator("h1")).toHaveText("Visit 1 1");
    await expect(lab.page).toHaveTitle("loaded");
    expect(await lab.stop()).toMatchObject({ state: "done", saved: { files: 2, steps: 0 } });
    const [document, ...others] = at(lab.arrived(), "https://visits.invalid/");
    expect(others).toEqual([]);
    expect([document!.rawHeaders, document!.request.headers["cookie"], document!.response!.headers["set-cookie"]]).toEqual([true, undefined, "sid=fictional; Path=/; HttpOnly"]);
    expect(at(lab.arrived(), "https://visits.invalid/data")[0]!.request.headers["cookie"]).toBe("sid=fictional");
  });
});

test("the files of a page survive an immediate change to another site", async () => {
  const files = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`https://first.invalid/file-${i}.bin`, { body: randomBytes(200_000), type: "application/octet-stream" }]));
  const capture = site({
    "https://first.invalid/": page(`<h1>First</h1><script>onload = () => { if (location.hash === "#go") Promise.all(${JSON.stringify(Object.keys(files))}.map((u) => fetch(u).then((r) => r.arrayBuffer()))).then(() => location.replace("https://second.invalid/")); }</script>`),
    ...files,
    "https://second.invalid/": page("<h1>Second</h1>"),
  });
  await withRecorder(capture, async (lab) => {
    await lab.page.evaluate(() => { location.hash = "go"; });
    await lab.record();
    await lab.page.waitForURL("https://second.invalid/");
    expect((await lab.stop()).state).toBe("done");
    const digests = Object.keys(files).map((url) => at(lab.arrived(), url).map((r) => r.sha256 ?? r.missing));
    const intact = Object.values(files).filter(({ body }, i) => digests[i]!.length === 1 && digests[i]![0] === sha256(body)).length;
    expect(intact).toBe(30);
  });
});

/** What a page is made of beyond its own files: frames, workers, other sites, redirects, queries, and texts that are not plain UTF-8. */
const latin = Buffer.from("/* Gr\xfc\xdfe */ window.latin = 'Gr\xfc\xdfe';", "latin1");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const zipped = "window.zipped = 'unpacked';".repeat(50);
const varied = {
  "https://varied.invalid/": page(`<h1>Varied</h1><img src="/old.png"><iframe src="https://frame.invalid/"></iframe>
<script src="/latin.js" charset="iso-8859-1"></script><script src="/bom.js"></script><script src="/zipped.js"></script>
<script>new Worker("/worker.js").onmessage = async (e) => {
  const [a, b] = await Promise.all(["one", "two"].map((q) => fetch("/list?q=" + q).then((r) => r.text())));
  document.querySelector("h1").textContent = [e.data, a, b, window.latin, window.bom, window.zipped.length, document.querySelector("img").naturalWidth].join(" ");
}</script>`),
  "https://varied.invalid/old.png": { body: "", status: 302, headers: { location: "https://images.invalid/new.png" } },
  "https://images.invalid/new.png": { body: png, type: "image/png" },
  "https://varied.invalid/latin.js": { body: latin, type: "text/javascript" },
  "https://varied.invalid/bom.js": { body: "\ufeffwindow.bom = 'with a mark';", type: "text/javascript" },
  "https://varied.invalid/zipped.js": { body: gzipSync(zipped), type: "text/javascript", headers: { "content-encoding": "gzip" } },
  "https://varied.invalid/worker.js": { body: `fetch("/list?q=worker").then((r) => r.text()).then((t) => postMessage(t));`, type: "text/javascript" },
  "https://varied.invalid/list?q=one": { body: "first", type: "text/plain" },
  "https://varied.invalid/list?q=two": { body: "second", type: "text/plain" },
  "https://varied.invalid/list?q=worker": { body: "from the worker", type: "text/plain" },
  "https://frame.invalid/": page(`<p>Framed</p><script src="/inner.js"></script>`),
  "https://frame.invalid/inner.js": { body: "window.inner = true;", type: "text/javascript" },
} satisfies Record<string, File>;
const varying = "from the worker first second Grüße with a mark 8 1";

test("everything a varied page loads arrives, and replays from the recording alone", async () => {
  let arrived!: Arrived;
  await withRecorder(site(varied), async (lab) => {
    await expect(lab.page.locator("h1")).toHaveText(varying);
    await lab.record();
    await expect(lab.page.locator("h1")).toHaveText(varying);
    expect((await lab.stop()).state).toBe("done");
    arrived = lab.arrived()!;
  });
  const unpacked = { ...varied, "https://varied.invalid/zipped.js": { body: zipped } };
  for (const [url, { body }] of Object.entries(unpacked)) expect.soft(at(arrived, url).map((r) => (r.length === null ? "" : r.sha256)), url).toEqual([body.length ? sha256(body) : ""]);

  const again = site(Object.fromEntries(arrived.resources.filter((r) => r.response).map(({ request, response, body }) => [request.url, {
    body: Buffer.from(body ?? "", "base64"), type: response!.headers["content-type"]!, status: response!.status, headers: response!.headers["location"] ? { location: response!.headers["location"] } : {},
  }])));
  await withRecorder({ ...again, manifest: { ...again.manifest, source: { ...again.manifest.source, page: "https://varied.invalid/" } } }, async (lab) => {
    await expect(lab.page.locator("h1")).toHaveText(varying);
    // The browser asks for a few things of its own. They end at the proxy too.
    const page = new Set(Object.keys(varied).map((url) => new URL(url).origin));
    expect(lab.origin.traffic.filter((t) => page.has(new URL(t.url).origin) && t.outcome !== "asset" && !t.url.endsWith("/favicon.ico"))).toEqual([]);
  });
});

const observed = site({
  "https://steps.invalid/": page(`<main><h1>Steps</h1><button id="open"><span>Open</span></button>
<fieldset><legend>Colour</legend><label><input type="radio" name="c" checked>Red</label><label><input type="radio" name="c">Blue</label></fieldset>
<label>Name <input id="name"></label><outer-card></outer-card>
<dialog aria-label="Details"><button id="close">Close</button></dialog></main>
<script>
const define = (name, html) => customElements.define(name, class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = html; } });
define("inner-card", "<button aria-label='Deep inside'>x</button>"); define("outer-card", "<section aria-label='Card'><inner-card></inner-card></section>");
document.querySelector("#open").onclick = () => document.querySelector("dialog").showModal();
</script>`),
});
const seen = (page: Page) => page.evaluate(() => ({
  names: Object.getOwnPropertyNames(window).length, ratio: devicePixelRatio, size: [innerWidth, innerHeight],
  hooks: [Element.prototype.attachShadow, window.scrollTo, history.pushState, EventTarget.prototype.addEventListener].every((f) => String(f).includes("[native code]")),
}));

test("steps match what the lab observes, and the page notices nothing", async () => {
  await withRecorder(observed, async (lab) => {
    const before = await seen(lab.page);
    expect(before.ratio).toBe(2);
    await lab.record();
    await expect(lab.page.locator("h1")).toBeVisible();
    // Chrome's warning bar takes some height. It has to be there before the page loads. A new page may be a pixel off for a moment.
    await lab.page.waitForTimeout(300);
    const during = await seen(lab.page);
    expect({ ...during, size: during.size[0] }).toEqual({ ...before, size: before.size[0] });
    const expected: unknown[] = [];
    const press = async (key: string) => {
      await lab.page.keyboard.press(key);
      await lab.page.waitForTimeout(400);
      const { role, name, states } = await observeFocus(lab.page);
      expected.push({ key, role, name, states });
    };
    for (const key of ["Tab", "Enter", "Escape", "Tab", "ArrowDown", "Tab"]) await press(key);
    await lab.page.keyboard.type("Secret 4711", { delay: 20 });
    await lab.page.waitForTimeout(400);
    await press("Tab");
    // As long as a person holds the button. The dialog opens on release and puts the page out of reach.
    await lab.page.getByRole("button", { name: "Open" }).click({ delay: 80 });
    await lab.page.waitForTimeout(400);
    // Its effect has to be there although the recording ends right after it.
    await lab.page.keyboard.press("Escape");
    expect((await lab.stop()).state).toBe("done");
    expect(await seen(lab.page)).toEqual(during);
    const { steps, environment } = lab.arrived()!;
    expect(environment).toMatchObject({ scaleFactor: 2, viewport: { width: during.size[0], height: during.size[1] } });
    expect(JSON.stringify(steps)).not.toContain("4711");
    const typed = steps.findIndex((s) => s.action.key === "Text");
    expect(steps.map((s) => s.action.key ?? s.action.kind)).toEqual(["Tab", "Enter", "Escape", "Tab", "ArrowDown", "Tab", "Text", "Tab", "click", "Escape"]);
    const keys = steps.filter((_, i) => i !== typed && i < 8).map(({ action, after: { element: { role, name, states } } }) => ({ key: action.key, role, name, states }));
    expect(keys).toEqual(expected);
    const open = { role: "button", name: "Open", within: [{ role: "main", name: "" }] };
    expect(steps[8]).toMatchObject({ action: { target: open }, before: { name: "Deep inside", within: [{ role: "region", name: "Card" }, { role: "main" }] }, after: { element: { name: "Close", within: [{ role: "dialog", name: "Details" }] }, sameElement: false } });
    expect(steps[9]).toMatchObject({ before: { name: "Close" }, after: { kind: "focus", element: open } });
  }, { args: ["--force-device-scale-factor=2"] });
});

test("text that comes without a key is a step too, and what a key does to a field is not another one", async () => {
  const form = site({ "https://form.invalid/": page(`<label>Name <input></label><label><input type="checkbox">Yes</label>`) });
  await withRecorder(form, async (lab) => {
    await lab.record();
    await expect(lab.page.getByLabel("Name")).toBeVisible();
    const { keyboard } = lab.page;
    const calm = () => lab.page.waitForTimeout(500);
    await keyboard.press("Tab");
    await calm();
    // As from a menu, from dictation, or filled in by the browser.
    await keyboard.insertText("Zoltan 4711");
    await calm();
    await keyboard.insertText("Zoltan 4712");
    await calm();
    await keyboard.press("Tab");
    await calm();
    await keyboard.press("Space");
    await calm();
    await lab.stop();
    const { steps } = lab.arrived()!;
    expect(steps.map((s) => s.action.key)).toEqual(["Tab", "Text", "Tab", "Space"]);
    expect(steps[1]).toMatchObject({ before: { name: "Name" }, after: { sameElement: true, element: { name: "Name" } } });
    expect(JSON.stringify(steps)).not.toContain("Zoltan");
  });
});
