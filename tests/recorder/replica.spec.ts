import { openCapture } from "@ba-lab/capture";
import type { Explain } from "@ba-lab/local-runtime";
import { openRecording, type SavedRecording } from "@ba-lab/recorder";
import { missingPage, openReplica, repeat, type Replica, reportOf, type Result, toMarkdown } from "@ba-lab/replica";
import { expect, type Page, test } from "@playwright/test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { written } from "../../packages/recorder/tests/consents.ts";
import { type File, site } from "./site.ts";
import { hasExtension, type Lab, withRecorder } from "./support.ts";

test.skip(!hasExtension, "missing-input: no built extension in .private/extension");

let folder: string;
test.beforeEach(() => { folder = mkdtempSync(path.join(tmpdir(), "journey-recordings-")); });
test.afterEach(() => { rmSync(folder, { recursive: true, force: true }); });
/** Everything on disk, as one text. */
const disk = () => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => `${f.name}\n${readFileSync(path.join(f.parentPath, f.name), "latin1")}`).join("\n");
const saved = () => openRecording(folder, readdirSync(folder)[0]!);

async function replicaOf(recording: SavedRecording, work: (replica: Replica) => Promise<void>, explain?: Explain, missed?: (method: string, url: string) => void): Promise<void> {
  const replica = await openReplica(recording, { headless: true, ...(explain && { explain }), ...(missed && { missed }) });
  try { await work(replica); } finally { await replica.close(); }
}
const verdicts = (results: readonly Result[]) => results.map((r) => [r.action, r.verdict, ...r.differences.map((d) => `${d.what}: ${d.recorded} → ${d.replica}`)]);
/** As long as the recording waits for the focus to come to rest, and a little longer. */
const act = async (page: Page, ...actions: readonly (() => Promise<void>)[]) => { for (const action of actions) { await action(); await page.waitForTimeout(500); } };

const html = (body: string): File => ({ body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>Replica sample</title><link rel="icon" href="data:,">${body}</html>` });
const json = (value: unknown): File => ({ body: JSON.stringify(value), type: "application/json" });
const sample = site({
  "https://replica.invalid/?from=start": html(`<main><h1>Sample</h1>
<button id="faq" aria-expanded="false">Question</button><p hidden>Answer</p><button id="open">Details</button>
<ul><li><button>Remove</button><li><button>Remove</button></ul><outer-card></outer-card>
<label>Search <input id="search" role="combobox" aria-expanded="false"></label><p id="found"></p>
<iframe title="Framed" src="https://frame.invalid/"></iframe><iframe title="Notice" src="https://notice.invalid/"></iframe><a href="/second">Second page</a>
<dialog aria-label="More"><button id="close">Close</button></dialog></main><script src="/app.js"></script>`),
  "https://replica.invalid/app.js": { type: "text/javascript", body: `
const $ = (s) => document.querySelector(s);
$("#faq").onclick = (e) => { const open = e.target.ariaExpanded !== "true"; e.target.ariaExpanded = open; e.target.nextElementSibling.hidden = !open; };
$("#open").onclick = () => $("dialog").showModal(); $("#close").onclick = () => $("dialog").close();
document.querySelectorAll("li button").forEach((b) => { b.onclick = () => { b.closest("li").remove(); $("#faq").focus(); }; });
onmessage = () => $("[title=Notice]").remove();
customElements.define("outer-card", class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = "<section aria-label='Card'><button>Inside</button></section>"; } });
$("#search").oninput = async (e) => { const r = await (await fetch("/find?q=" + encodeURIComponent(e.target.value))).json(); e.target.ariaExpanded = true; $("#found").textContent = r.found; };` },
  "https://replica.invalid/find": json({ found: 3 }),
  "https://replica.invalid/second": html(`<main><h1>Second</h1><a href="/?from=start">Back</a></main>`),
  "https://notice.invalid/": html(`<button onclick="parent.postMessage('close', '*')">Close the notice</button>`),
  "https://frame.invalid/": html(`<button onclick="this.ariaPressed = this.ariaPressed !== 'true'" aria-pressed="false">In the frame</button>`),
});

test("a page is recorded in the side panel, saved, and its replica repeats every step", async () => {
  await withRecorder(sample, async (lab) => {
    const { page } = lab;
    const panel = await lab.panel();
    await panel.click("Record");
    await panel.shows("Recording");
    await expect(page.getByRole("button", { name: "Question" })).toBeVisible();
    await page.waitForTimeout(500);
    const key = (name: string) => () => page.keyboard.press(name);
    const click = (name: string, nth = 0) => () => page.getByRole("button", { name }).nth(nth).click({ delay: 60 });
    // The frame goes with the click, before it can say what the click did.
    await act(page, () => page.frameLocator("[title=Notice]").getByRole("button").click({ delay: 60 }));
    await act(page, key("Tab"), key("Enter"), key("Space"), click("Details"), key("Escape"), click("Remove", 1), click("Inside"),
      () => page.frameLocator("[title=Framed]").getByRole("button").click({ delay: 60 }), key("Space"),
      () => page.getByRole("combobox").click({ delay: 60 }), () => page.keyboard.type("Zoltan"), key("Tab"), () => page.getByRole("link").click({ delay: 60 }));
    await page.waitForURL("**/second");
    await page.waitForTimeout(500);
    await act(page, key("Tab"));
    await panel.click("Stop");
    await panel.shows("Please review");
    expect(readdirSync(folder)).toEqual([]);
    await panel.click("Keep", "What you entered, or what was in the page's address");
    await panel.click("Save");
    await panel.shows(/Saved as replica-invalid-\d{4}-\d\d-\d\d: 6 files.* 0 left out, 15 steps/);
    await panel.shows("pnpm replica:check -- replica-invalid-");
  }, { recordings: folder });
  expect(disk()).not.toContain("Zoltan");
  const recording = saved();
  await replicaOf(recording, async (replica) => {
    const results = await repeat(replica, recording.file.steps);
    const same = (action: string) => [action, "same"];
    expect(verdicts(results)).toEqual([
      same('Click on button "Close the notice"'), same("Press Tab"), same("Press Enter"), same("Press Space"), same('Click on button "Details"'), same("Press Escape"), same('Click on button "Remove"'), same('Click on button "Inside"'),
      same('Click on button "In the frame"'), same("Press Space"), same('Click on combobox "Search"'), ["Type text", "not-comparable"], same("Press Tab"), same('Click on link "Second page"'), same("Press Tab"),
    ]);
    const report = reportOf(recording, replica, results);
    expect([report.steps, report.unanswered, report.errors]).toEqual([{ same: 14, different: 0, notComparable: 1 }, [], []]);
    expect(toMarkdown(report)).toContain("No step differs from the recording.");
  });
});

test("pages that open in tabs of their own are part of the replica, and one that was not opened is named", async () => {
  const item = (name: string) => html(`<main><h1>${name}</h1><button aria-pressed="false">Remember</button><iframe></iframe><iframe></iframe></main><script src="/item.js"></script>`);
  const [list, first, second] = ["https://list.invalid/?q=red", "https://list.invalid/item?id=1", "https://list.invalid/item?id=2"];
  await withRecorder(site({
    // Both react to the press, so no click follows: one goes away, the other opens the next page.
    "https://shop.invalid/": html(`<main><button onmousedown="this.remove()">Hide the hint</button><ul role="listbox" aria-label="Suggestions"><li role="option" onmousedown="location.href = '${list}'">red</li></ul></main>`),
    // Sent twice, and with a header that cannot be sent again.
    [list]: { ...html(`<main><a target="_blank" href="${first}">First item</a> <button onclick="window.open('${second}')">Second item</button> <a target="_blank" href="/item?id=3">Third item</a></main>`), headers: { "content-security-policy": "img-src 'self'\nfont-src 'self'", "referrer-policy": "\u2013" } },
    [first]: item("First"), [second]: item("Second"),
    "https://list.invalid/item.js": { type: "text/javascript", body: `document.querySelector("button").onclick = (e) => { e.target.ariaPressed = "true"; };
// Two frames without an address. Only the second one has something.
frames[1].document.body.innerHTML = "<button>Agree</button>";` },
  }), async (lab) => {
    const { page } = lab;
    const click = async (on: Page, role: "button" | "link" | "option", name: string, target = on.getByRole(role, { name })) => {
      await target.hover();
      await on.waitForTimeout(150);
      await target.click({ delay: 60 });
      await on.waitForTimeout(600);
    };
    await lab.record();
    await click(page, "button", "Hide the hint");
    await click(page, "option", "red");
    for (const [role, name] of [["link", "First item"], ["button", "Second item"]] as const) {
      const [tab] = await Promise.all([lab.context.waitForEvent("page"), click(page, role, name)]);
      await click(tab, "button", "Remember");
      await click(tab, "button", "Agree", tab.frameLocator("iframe >> nth=1").getByRole("button"));
      await page.bringToFront();
    }
    await lab.stop();
    // A page that had begun before anybody listened is loaded once more, and never again.
    expect(lab.origin.traffic.filter((t) => t.type === "document" && t.url === "https://list.invalid/item?id").length).toBeLessThanOrEqual(4);
  }, { recordings: folder });
  const recording = saved();
  await replicaOf(recording, async (replica) => {
    const results = await repeat(replica, recording.file.steps);
    expect(verdicts(results)).toEqual(['button "Hide the hint"', 'option "red"', 'link "First item"', 'button "Remember"', 'button "Agree"', 'button "Second item"', 'button "Remember"', 'button "Agree"'].map((name) => [`Click on ${name}`, "same"]));
    expect(replica.page.context().pages().map((p) => p.url())).toEqual([list, first, second]);
    expect(reportOf(recording, replica, results)).toMatchObject({ unanswered: [], errors: [] });
  });
  await replicaOf(recording, async ({ page }) => {
    await page.goto(list);
    const [tab] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Third item" }).click()]);
    await expect(tab.getByRole("heading")).toHaveText("This page is not in the recording");
    await expect(tab.locator("body")).toContainText("https://list.invalid/item?id=3");
  }, missingPage);
});

for (const choice of ["Keep", "Replace by placeholders"]) test(`a chat that waits for the decision about cookies: ${choice}`, async () => {
  const [sid, consent] = ["9f8e7d6c5b4a39281706", written({ at: Date.now(), vendors: 1200 })];
  await withRecorder(site({
    "https://shop.invalid/": html(`<main><button>Accept all</button><a href="/chat">Chat</a></main><script>document.querySelector("button").onclick = async (e) => {
  const { consent } = await (await fetch("https://consent.shop.invalid/accept", { credentials: "include" })).json();
  if (consent.startsWith("C")) e.target.remove();
};</script>`),
    // Only the server sets the cookie.
    "https://consent.shop.invalid/accept": { ...json({ consent }), headers: { "set-cookie": `sid=${sid}; Domain=shop.invalid; Path=/\nchoice=${consent}; Domain=shop.invalid; Path=/; Max-Age=3600; Secure; SameSite=Lax` } },
    "https://shop.invalid/chat": html(`<main><button>Ask</button><p role="status"></p></main><script>
const decided = new Promise((resolve) => { if (/choice=C/.test(document.cookie)) resolve(); else fetch("/dialog.html").catch(() => 0); });
document.querySelector("button").onclick = async () => {
  const say = (text) => { document.querySelector("p").textContent = text; };
  say("One moment"); await decided; say((await (await fetch("/reply")).json()).text);
};</script>`),
    "https://shop.invalid/reply": json({ text: "Good day" }),
  }), async (lab) => {
    const { page } = lab;
    const panel = await lab.panel();
    await panel.click("Record");
    await panel.shows("Recording");
    await act(page, () => page.getByRole("button", { name: "Accept all" }).click({ delay: 60 }), () => page.getByRole("link", { name: "Chat" }).click({ delay: 60 }), () => page.getByRole("button", { name: "Ask" }).click({ delay: 60 }));
    await expect(page.getByRole("status")).toHaveText("Good day");
    await panel.click("Stop");
    await panel.shows("Please review");
    await panel.shows(/Your decision in the cookie dialog\s+choice\s/);
    expect(await panel.text()).not.toContain(consent.slice(0, 20));
    await panel.click(choice, "Your decision in the cookie dialog");
    await panel.click("Save");
    await panel.shows(/4 files.*0 left out, 3 steps/);
  }, { recordings: folder });
  for (const value of [sid, consent, "sid="]) expect(disk()).not.toContain(value);
  const recording = saved();
  const missed: string[] = [];
  await replicaOf(recording, async (replica) => {
    const { page } = replica;
    await page.getByRole("button", { name: "Accept all" }).click();
    await page.waitForTimeout(300);
    await page.getByRole("link", { name: "Chat" }).click();
    await page.getByRole("button", { name: "Ask" }).click();
    if (choice === "Keep") await expect(page.getByRole("status")).toHaveText("Good day");
    else await expect.poll(() => missed).toEqual(["GET https://shop.invalid/dialog.html"]);
  }, missingPage, (method, url) => missed.push(`${method} ${url}`));
  if (choice === "Keep") await replicaOf(recording, async (replica) => {
    expect(verdicts(await repeat(replica, recording.file.steps))).toEqual(['button "Accept all"', 'link "Chat"', 'button "Ask"'].map((name) => [`Click on ${name}`, "same"]));
    expect(replica.unanswered()).toEqual([]);
  });
  expect(missed).toHaveLength(choice === "Keep" ? 0 : 1);
});

test("a replica that behaves differently is reported", async () => {
  const original = {
    "https://changing.invalid/": html(`<main><button aria-expanded="false" onclick="this.ariaExpanded = this.ariaExpanded !== 'true'">One</button><button>Two</button></main>`),
  };
  await withRecorder(site(original), async (lab) => {
    await lab.record();
    await lab.page.waitForTimeout(300);
    await act(lab.page, () => lab.page.keyboard.press("Tab"), () => lab.page.keyboard.press("Enter"), () => lab.page.getByRole("button", { name: "Two" }).click({ delay: 60 }));
    await lab.stop();
  }, { recordings: folder });
  const recording = saved();
  const changed = (from: string, to: string): SavedRecording => ({ ...recording, capture: { ...recording.capture, read: (asset) => Buffer.from(recording.capture.read(asset).toString().replace(from, to)) } });
  await replicaOf(changed("onclick=\"this", "onclick=\"0 && this"), async (replica) => {
    expect(verdicts(await repeat(replica, recording.file.steps.slice(0, 2)))).toEqual([["Press Tab", "same"], ["Press Enter", "different", "focus after, expanded: true → false"]]);
  });
  await replicaOf(changed(">Two<", ">Three<"), async (replica) => {
    expect(verdicts(await repeat(replica, recording.file.steps.slice(2)))).toEqual([['Click on button "Two"', "different", expect.stringContaining("focus before"), 'clicked element: button "Two", 1 of 1 → 0 of them']]);
  });
});

test("a planted token, a mail address and a private picture are held back, and nothing of them is on disk", async () => {
  const [token, mail] = ["Zk3x9Qp7Lm2Vt8Rw5Ny1", "jo.doe@sample.invalid"];
  const picture = Buffer.concat([Buffer.from("iVBORw0KGgo=", "base64"), Buffer.alloc(400, "private picture")]);
  await withRecorder(site({
    "https://planted.invalid/": { ...html(`<meta name="csrf-token" content="${token}"><main><h1>Planted</h1><button aria-label="Write to ${mail}">Write</button><img alt="" src="/me.png"></main>
<script>fetch("/profile?t=${token}"); localStorage.session = "${token}";</script>`), headers: { "set-cookie": `sid=${token}; Path=/` } },
    "https://planted.invalid/profile": json({ mail, token }),
    "https://planted.invalid/me.png": { body: picture, type: "image/png", headers: { "cache-control": "private" } },
  }), async (lab) => {
    const panel = await lab.panel();
    await panel.click("Record");
    await panel.shows("Recording");
    await expect(lab.page.locator("h1")).toBeVisible();
    await lab.page.waitForTimeout(500);
    await act(lab.page, () => lab.page.keyboard.press("Tab"));
    await panel.click("Stop");
    await panel.shows("Please review");
    const text = await panel.text();
    for (const shown of [mail, "planted.invalid/me.png", "One value of this browser session", "2 questions are open."]) expect(text).toContain(shown);
    expect(text).not.toContain(token);
    await panel.click("Save");
    await panel.shows("The page itself would be left out");
    expect(readdirSync(folder)).toEqual([]);
    await panel.click("Replace by placeholders", "E-mail addresses");
    await panel.click("Save");
    await panel.shows(/2 files.*1 left out, 1 steps/);
  }, { recordings: folder });
  const all = disk();
  for (const value of [token, mail, "jo.doe", "private picture"]) expect(all, value).not.toContain(value);
  const recording = saved();
  expect(recording.file.leftOut).toEqual([{ method: "GET", url: "https://planted.invalid/me.png", reason: "media" }]);
  await replicaOf(recording, async (replica) => {
    expect(verdicts(await repeat(replica, recording.file.steps))).toEqual([["Press Tab", "same"]]);
    expect(reportOf(recording, replica, []).unanswered).toEqual([{ outcome: "no-local-answer", method: "GET", url: "https://planted.invalid/me.png" }]);
  });
});

test("a recording ends when somebody types a password, and only starts in a private window", async () => {
  const kept = async (lab: Lab) => { expect((await lab.status()).state).not.toBe("done"); expect(readdirSync(folder)).toEqual([]); };
  await withRecorder(site({ "https://secret.invalid/": html(`<label>Password <input type="password"></label>`) }), async (lab) => {
    const panel = await lab.panel();
    await panel.click("Record");
    await panel.shows("Recording");
    await lab.page.getByLabel("Password").fill("fictional 4711");
    await panel.shows("Somebody is signing in, or is signed in");
    await kept(lab);
    const open = await lab.context.newPage();
    await open.goto("https://secret.invalid/");
    const message = await lab.worker.evaluate(async () => {
      const { chrome, recorder } = globalThis as any;
      const tab = (await chrome.tabs.query({})).find((t: { url?: string; incognito: boolean }) => !t.incognito && t.url?.startsWith("https://secret.invalid/"));
      await recorder.reset();
      return recorder.record(tab.id).then(() => "started", (error: Error) => error.message);
    });
    expect(message).toBe("private-window");
    await kept(lab);
  }, { recordings: folder });
});

/** A page that was exported by hand once. The recorder has to get the same out of it. */
const reference = path.resolve(import.meta.dirname, "../../.private/captures/p01-guidance");

test("a real page that was exported by hand is recorded with the same files, and its steps are repeated", async () => {
  test.skip(!existsSync(reference), "missing-input: no reviewed reference capture on this machine");
  test.setTimeout(180_000);
  const capture = openCapture(reference);
  const loaded = new Set<string>();
  await withRecorder(capture, async (lab) => {
    const { page } = lab;
    const panel = await lab.panel();
    lab.context.on("request", (r) => { const url = new URL(r.url()); loaded.add(url.origin + url.pathname); });
    await panel.click("Record");
    await panel.shows("Recording");
    const dialog = page.getByRole("dialog").getByRole("button").last();
    await dialog.waitFor();
    await page.waitForTimeout(2000);
    await act(page, () => dialog.click({ delay: 60 }));
    await page.waitForTimeout(1500);
    const question = page.locator("main").getByRole("button", { expanded: false }).last();
    await question.scrollIntoViewIfNeeded();
    await act(page, () => question.click({ delay: 60 }), ...["Enter", "Enter", "Tab", "Shift+Tab"].map((k) => () => page.keyboard.press(k)));
    await panel.click("Stop");
    await panel.shows("Please review", 60_000);
    await lab.worker.evaluate(() => {
      const { recorder } = globalThis as any;
      return recorder.save({ name: "reference", without: [], answers: Object.fromEntries(recorder.status.review.questions.map((q: { kind: string }) => [q.kind, "keep"])) });
    });
    await panel.shows("Saved as reference", 60_000);
  }, { recordings: folder });
  const recording = saved();
  const digests = new Map<string, Set<string>>();
  for (const a of recording.capture.manifest.assets) digests.set(a.url, (digests.get(a.url) ?? new Set()).add(a.sha256));
  const expected = capture.manifest.assets.filter((a) => loaded.has(a.url));
  expect(expected.length).toBeGreaterThan(20);
  expect(expected.filter((a) => !digests.get(a.url)?.has(a.sha256)).map((a) => a.url)).toEqual([]);
  expect(recording.file.altered).toEqual([]);
  await replicaOf(recording, async (replica) => {
    const results = await repeat(replica, recording.file.steps);
    expect(verdicts(results).map(([, ...rest]) => rest)).toEqual(results.map(() => ["same"]));
    expect(results).toHaveLength(6);
  });
});
