import type { Asset, Capture } from "@ba-lab/capture";
import type { Fixture } from "@ba-lab/fixtures";

/** A small page owned by this project. It proves that the harness works and says nothing about the BA. */
const files: Readonly<Record<string, readonly [mime: string, body: string]>> = {
  "https://sample.invalid/": ["text/html", `<!doctype html><html lang="en"><title>Harness sample</title>
<main><h1>Harness sample</h1><p id="who">nobody</p>
<button aria-expanded="false" aria-controls="answer">Question</button><div id="answer" hidden>Answer</div>
<sample-card></sample-card><a href="https://sample.invalid/next?from=sample">Continue</a>
<a href="https://sample.invalid/other" target="_blank">New tab outside</a><a href="https://sample.invalid/" target="_blank">New tab inside</a></main>
<script type="module" src="./app.js"></script></html>`],
  "https://sample.invalid/app.js": ["application/javascript", `
document.querySelector("button").onclick = (e) => { const open = e.target.getAttribute("aria-expanded") !== "true"; e.target.setAttribute("aria-expanded", open); document.querySelector("#answer").hidden = !open; };
customElements.define("sample-card", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "open" }).innerHTML = "<button aria-label='Inside shadow'>x</button>"; } });
fetch("https://api.sample.invalid/person/42").then((r) => r.json()).then((p) => { document.querySelector("#who").textContent = p.name; });`],
  // Not used by the page itself. A module of another origin only loads if that origin allows it.
  "https://static.sample.invalid/extra.js": ["application/javascript", "export const loaded = true;"],
};

const assets: Asset[] = Object.entries(files).map(([url, [mimeType, body]]) => ({
  url, path: url, sha256: "", bytes: body.length, mimeType, status: 200, headers: { "content-type": mimeType }, sizeMatchesOriginal: true,
}));

export const sampleCapture: Capture = {
  directory: "",
  manifest: {
    schema: "ba-lab/capture@1", id: "harness-sample", origin: "project-sample", allowedHosts: ["sample.invalid"], assets, endpoints: [], excluded: [],
    source: { page: "https://sample.invalid/", capturedOn: "2026-12-30", environment: { chrome: null, platform: null, language: null } },
  },
  read: (asset) => Buffer.from(files[asset.url]![1]),
};
export const sampleExperience = { startUrl: "https://sample.invalid/", browser: { locale: "en-US", timezone: "UTC", viewport: { width: 800, height: 600 } } };
export const signedInSample = (): Fixture => ({
  name: "sample-person", condition: "Harness only",
  seed: () => ({ storage: [{ origin: "https://sample.invalid", sessionStorage: { session: "fictional" } }], cookies: [{ name: "sid", value: "fictional", domain: "sample.invalid", path: "/" }] }),
  routes: [{ method: "GET", url: "https://api.sample.invalid/person/{id}", answer: { status: 200, body: { name: "Sample Person" } } }],
});
