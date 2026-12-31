import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { handedTokens, personalValues } from "../src/personal.ts";
import { finder, Pieces } from "../src/values.ts";
import { written } from "./consents.ts";
import { type Decision, keepIn, openRecording, type Recording, type Review } from "../src/index.ts";

type Answer = Readonly<{ url: string; body?: string | Buffer; type?: string; headers?: Record<string, string>; kind?: string; status?: number; ask?: Record<string, string>; post?: string; at?: number; missing?: "too-large"; raw?: boolean }>;
const site = "https://sample.invalid";
const shared = { "cache-control": "public, max-age=3600" };
const environment = { userAgent: "Mozilla/5.0 Chrome/143.0", language: "en", timezone: "UTC", viewport: { width: 800, height: 600 }, scaleFactor: 1 };
const seen = (role: string, name: string) => ({ role, name, states: {}, within: [{ role: "main", name: "" }], position: { index: 0, of: 1 } });
const key = (name: string, atMs: number, after: string, url = `${site}/`): Recording["steps"][number] => ({
  atMs, url, before: null, action: { kind: "key", key: name, modifiers: [] }, after: { kind: "focus", element: seen("button", after), sameElement: false, url, dialogs: [] },
});

function recording(answers: readonly Answer[], more: Partial<Recording> = {}): Recording {
  return {
    page: answers[0]!.url, environment, steps: [], storage: [], ...more,
    resources: answers.map(({ url, body = "", type = "text/html", headers = {}, kind = "Fetch", status = 200, ask = {}, post = null, at, missing, raw = true }, i) => {
      const bytes = Buffer.from(body as string);
      return {
        body: bytes.length && !missing ? bytes : null,
        resource: {
          type: "resource", id: i + 1, startedAtMs: 1000 + (at ?? i * 10), kind: i === 0 ? "Document" : kind, size: bytes.length, rawHeaders: raw, encoding: bytes.length ? "base64" : null,
          request: { method: post === null ? "GET" : "POST", url, headers: ask, body: post }, response: { status, mimeType: type, headers: { "content-type": type, ...headers } }, ...(missing && { missing }),
        },
      };
    }),
  };
}

const folders: string[] = [];
afterEach(() => { for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true }); });
function open(from: Recording) {
  const folder = mkdtempSync(path.join(tmpdir(), "journey-keep-"));
  folders.push(folder);
  const told: string[] = [];
  const waiting = keepIn(folder)(from, (stage, done, of) => told.push(`${stage} ${done}/${of}`));
  const kinds = (review: Review) => Object.fromEntries(review.questions.map((q) => [q.kind, q.examples]));
  return {
    folder, told, review: waiting.review, asked: kinds(waiting.review),
    decide: (answers: Decision["answers"] = {}, more: Partial<Decision> = {}) => waiting.save({ name: "one", without: [], answers, ...more }),
    /** Everything on disk, as one text. */
    disk: () => (existsSync(folder) ? readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => f.name + readFileSync(path.join(f.parentPath, f.name), "latin1")).join("\n") : ""),
    saved: () => openRecording(folder, "one"),
  };
}
const html = (body: string) => `<!doctype html><title>Sample</title><main>${body}</main>`;

test("what is the same for everybody is kept byte by byte, without a question", () => {
  const script = "/* by someone@sample.invalid */ start('Grüße')";
  const r = open(recording([
    { url: `${site}/?page=2`, body: html("<h1>Hello</h1>") }, { url: `${site}/a.js?v=1`, body: script, type: "text/javascript" },
    { url: `${site}/logo.png`, body: Buffer.alloc(500, 1), type: "image/png", headers: shared }, { url: `${site}/old`, status: 302, headers: { location: "/new" } },
  ], { steps: [key("Tab", 1500, "Hello")] }));
  assert.deepEqual([r.review.questions, r.review.replaced], [[], 0]);
  assert.match(r.review.name, /^sample-invalid-\d{4}-\d\d-\d\d$/);
  assert.equal(r.disk(), "");
  assert.deepEqual([r.told[0], r.told.at(-1), new Set(r.told.map((t) => t.split(" ")[0]))], ["contents 0/4", "questions 1/1", new Set(["contents", "addresses", "questions"])]);
  assert.ok("saved" in r.decide());
  const { capture, file } = r.saved();
  assert.deepEqual(capture.manifest.assets.map((a) => [a.url, a.sizeMatchesOriginal, a.request?.query]), [
    [`${site}/`, true, [["page", "2"]]], [`${site}/a.js`, true, [["v", "1"]]], [`${site}/logo.png`, true, []], [`${site}/old`, true, []],
  ]);
  assert.equal(capture.read(capture.manifest.assets[1]!).toString(), script);
  assert.equal(capture.manifest.assets[3]!.headers["location"], "/new");
  assert.deepEqual([file.start, file.leftOut, file.altered], [{ url: `${site}/`, query: [["page", "2"]], hash: "" }, [], []]);
  assert.deepEqual(file.steps[0], { atMs: 500, address: { url: `${site}/`, query: [], hash: "" }, before: null, action: { kind: "key", key: "Tab", modifiers: [] }, after: { kind: "focus", element: seen("button", "Hello"), sameElement: false, address: { url: `${site}/`, query: [], hash: "" }, dialogs: [] } });
});

test("values of the session are replaced everywhere, also escaped, encoded and in part of a cookie", () => {
  const sid = "9f8e7d6c5b4a39281706";
  const token = "tok/3nA9+xY7zQ2wV5b";
  const r = open(recording([
    { url: `${site}/`, body: html(`<meta name="csrf-token" content="${token}"><script>state = {"id":"${sid}","t":"${token.replaceAll("/", "\\/")}"}</script>`), headers: { "set-cookie": `sid=${sid}; Path=/` } },
    { url: `${site}/data?t=${encodeURIComponent(token)}`, body: `{"echo":"${token}","visitor":"k1a2b3c4d5e6"}`, type: "application/json", ask: { cookie: `sid=${sid}` } },
    { url: `${site}/s/${sid}/next`, body: "{}", type: "application/json" },
    { url: `${site}/app.js`, body: "app('publickey12345abcdef')", type: "text/javascript" },
  ], { storage: ["k1a2b3c4d5e6", "publickey12345abcdef", '{"seen":true}'], steps: [key("Tab", 1500, `Sample ${sid}`)] }));
  assert.deepEqual([r.review.questions, r.review.replaced], [[], 3]);
  assert.ok("saved" in r.decide());
  const disk = r.disk();
  for (const secret of [sid, token, encodeURIComponent(token), token.replaceAll("/", "\\/"), "k1a2b3c4d5e6", "set-cookie"]) assert.ok(!disk.includes(secret), secret);
  assert.ok(disk.includes("publickey12345abcdef"));
  const { capture, file } = r.saved();
  assert.deepEqual(capture.manifest.assets.map((a) => a.sizeMatchesOriginal), [false, false, true, true]);
  assert.equal(file.altered.length, 2);
  assert.deepEqual(capture.manifest.assets[1]!.request!.query, [["t", null]]);
});

test("what was allowed in a cookie dialog is asked about, and only then kept, with its cookie", () => {
  const [sid, sent, kept] = ["9f8e7d6c5b4a39281706", written({ at: Date.UTC(2026, 11, 31, 16, 42) }), written({ at: Date.UTC(2026, 11, 31) })];
  const from = recording([
    { url: `${site}/`, body: html("<button>Accept</button>"), headers: { "set-cookie": `sid=${sid}; Path=/` } },
    { url: `${site}/accept`, body: JSON.stringify({ consent: sent }), type: "application/json", headers: { "set-cookie": `sid=${sid}; Path=/\nchoice=${sent}; Path=/; Max-Age=900; Secure\nid=${sid}|${sent}` } },
    // The same answer, and only the second one sets the cookie.
    { url: `${site}/state`, body: "{}", type: "application/json" }, { url: `${site}/state`, body: "{}", type: "application/json", headers: { "set-cookie": `choice=${sent}` } },
    { url: `${site}/next?consent=${sent}`, body: html(`<script>start("${sent}", "${sid}")</script>`), ask: { cookie: `sid=${sid}; choice=${sent}` } },
  ], { storage: [JSON.stringify({ choice: sent })] });
  const cookies = (r: ReturnType<typeof open>) => r.saved().capture.manifest.assets.map((a) => a.headers["set-cookie"]);
  for (const answers of [{}, { consent: "replace" }] as const) {
    const r = open(from);
    assert.deepEqual([r.review.questions, r.review.replaced], [[{ kind: "consent", examples: ["choice"], count: 1, files: [], onPage: false, choices: ["keep", "replace"] }], 1]);
    assert.ok("saved" in r.decide(answers));
    for (const value of [sid, sent, kept, "set-cookie", "choice="]) assert.ok(!r.disk().includes(value), value);
    assert.deepEqual([cookies(r), r.saved().file.leftOut], [[undefined, undefined, undefined, undefined], []]);
  }
  const r = open(from);
  assert.ok("saved" in r.decide({ consent: "keep" }));
  for (const value of [sid, sent]) assert.ok(!r.disk().includes(value), value);
  assert.deepEqual(cookies(r), [undefined, `choice=${kept}; Path=/; Secure`, undefined, `choice=${kept}`, undefined]);
  const { capture } = r.saved();
  assert.equal(capture.read(capture.manifest.assets[1]!).toString(), JSON.stringify({ consent: kept }));
  assert.match(capture.read(capture.manifest.assets[4]!).toString(), new RegExp(`start\\("${kept}", "0x0x`));
  assert.deepEqual(capture.manifest.assets[4]!.request!.query, [["consent", null]]);
  // A site may have it ready for everybody. Then there is nothing to hide, but the cookie is still the person's.
  const ready = open(recording([
    { url: `${site}/`, body: html("") }, { url: `${site}/dialog.js`, body: `accept("${kept}")`, type: "text/javascript" }, { url: `${site}/accept`, headers: { "set-cookie": `choice=${kept}` } },
  ]));
  assert.deepEqual(ready.asked, { consent: ["choice"] });
  assert.ok("saved" in ready.decide());
  assert.deepEqual(cookies(ready), [undefined, undefined, undefined]);
});

test("an address that the page keeps in the browser is no secret, but a token in it is", () => {
  const image = "https://img9f8e7d6c5b4a.sample.invalid/p/9f8e7d6c5b4a39281706.png";
  const token = "9a8b7c6d5e4f3a2b1c0d";
  const r = open(recording([
    { url: `${site}/`, body: html(`<img src="${image}"> img9f8e7d6c5b4a ${token}`) }, { url: image, body: "x", type: "image/png" },
  ], { storage: [image, `https://sample.invalid/back?t=${token}`, "img9f8e7d6c5b4a"] }));
  assert.deepEqual([r.review.questions, r.review.replaced], [[], 1]);
  r.decide();
  const { capture } = r.saved();
  assert.equal(capture.read(capture.manifest.assets[0]!).toString(), html(`<img src="${image}"> img9f8e7d6c5b4a 0x0x0x0x0x0x0x0x0x0x`));
});

test("a left-out value in the target of a redirect takes the redirect with it", () => {
  const r = open(recording([
    { url: `${site}/?name=Ildiko`, body: html("") }, { url: `${site}/me`, status: 302, headers: { ...shared, location: "/people/Ildiko" } },
  ]));
  assert.ok("saved" in r.decide());
  assert.deepEqual(r.saved().file.leftOut, [{ method: "GET", url: `${site}/me`, reason: "entered" }]);
  const replaced = open(recording([{ url: `${site}/?name=Ildiko`, body: html("") }, { url: `${site}/me`, status: 302, headers: { location: "/people/Ildiko" } }]));
  replaced.decide({ entered: "replace" });
  assert.equal(replaced.saved().capture.manifest.assets[1]!.headers["location"], `${site}/people/xxxxxx`);
  assert.ok(!replaced.disk().includes("Ildiko"));
});

const contact = [
  { url: `${site}/`, body: html("Write to jo.doe@sample.invalid or call <a href='tel:+49 30 1234567'>us</a>. DE89 3704 0044 0532 0130 00 <img src='/me.png'>") },
  { url: `${site}/me.png`, body: Buffer.alloc(500, 1), type: "image/png" }, { url: `${site}/late.json`, body: '{"mail":"jo.doe@sample.invalid"}', type: "application/json" },
] satisfies Answer[];

test("a file whose address cannot do without a value stays out, and the rest is saved", () => {
  const sid = "9f8e7d6c5b4a39281706";
  const from = recording([
    { url: `${site}/`, body: html("<h1>Hello</h1>"), headers: { "set-cookie": `sid=${sid}` } },
    // Entered here, and it comes back in an answer.
    { url: `${site}/ask`, post: JSON.stringify({ place: "Musterweg/Nord" }), body: JSON.stringify({ place: "Musterweg/Nord" }), type: "application/json" },
    { url: `${site}/a/Musterweg/Nord`, body: "one", type: "text/plain" },
    { url: `${site}/b?Musterweg%2FNord=1`, body: "two", type: "text/plain" },
    { url: `${site}/c`, status: 302, headers: { location: "https://[broken/Musterweg/Nord" } },
    { url: `https://${sid}.numbers.invalid/d`, body: "four", type: "text/plain" },
    { url: `${site}/Same`, body: "", type: "text/plain" }, { url: `${site}/same`, body: "", type: "text/plain" },
  ], { steps: [key("Tab", 1500, "Hello", `${site}/a/Musterweg/Nord`)] });
  const replaced = open(from);
  assert.deepEqual(replaced.asked, { entered: ["Musterweg/Nord"] });
  assert.ok("saved" in replaced.decide({ entered: "replace" }));
  const { capture, file } = replaced.saved();
  assert.deepEqual(capture.manifest.assets.map((a) => a.url), [`${site}/`, `${site}/ask`, `${site}/a/xxxxxxxxx/xxxx`, `${site}/b`, "https://0x0x0x0x0x0x00000000.numbers.invalid/d", `${site}/Same`, `${site}/same`]);
  assert.deepEqual(file.leftOut, [{ method: "GET", url: `${site}/c`, reason: "entered" }]);
  assert.equal(file.steps[0]!.address.url, `${site}/a/xxxxxxxxx/xxxx`);
  const open_ = open(from);
  assert.ok("saved" in open_.decide());
  assert.deepEqual(open_.saved().file.leftOut.map((l) => l.url), [`${site}/ask`, `${site}/*`, `${site}/b`, `${site}/c`]);
  assert.equal(open_.saved().file.steps[0]!.address.url, `${site}/*`);
  for (const r of [replaced, open_]) for (const value of [sid, "Musterweg"]) assert.ok(!r.disk().includes(value), value);
});

test("personal data and unknown pictures wait for an answer, and without one nothing of them is written", () => {
  const r = open(recording(contact));
  assert.deepEqual(r.asked, { email: ["jo.doe@sample.invalid"], phone: ["+49 30 1234567"], bank: ["DE89 3704 0044 0532 0130 00"], media: ["sample.invalid/me.png"] });
  assert.equal(r.review.questions.find((q) => q.kind === "email")!.onPage, true);
  const undecided = r.decide();
  assert.equal("review" in undecided && undecided.review.problem, "page-left-out");
  assert.equal(r.disk(), "");
  assert.ok("saved" in r.decide({ email: "replace", phone: "replace", bank: "replace" }));
  const disk = r.disk();
  for (const value of ["jo.doe", "1234567", "3704", "\x01\x01"]) assert.ok(!disk.includes(value), value);
  assert.match(disk, /xx\.xxx@xxxxxx\.xxxxxxx/);
  assert.deepEqual(r.saved().file.leftOut, [{ method: "GET", url: `${site}/me.png`, reason: "media" }]);
});

test("an answer applies to its own question only, and hosts can be left out", () => {
  const other = { url: "https://ads.invalid/x.js", body: "ad()", type: "text/javascript" };
  const r = open(recording([...contact, other]));
  assert.deepEqual(r.review.hosts.map((h) => [h.host, h.files]), [["sample.invalid", 3], ["ads.invalid", 1]]);
  assert.ok("saved" in r.decide({ email: "keep", phone: "keep", bank: "keep", media: "keep" }, { without: ["ads.invalid"] }));
  const { capture, file } = r.saved();
  assert.equal(capture.read(capture.manifest.assets[0]!).toString(), contact[0]!.body);
  assert.deepEqual(file.leftOut, [{ method: "GET", url: "https://ads.invalid/x.js", reason: "host" }]);
});

test("what somebody typed is never written without a yes, wherever it comes back", () => {
  const typed = (more: readonly Answer[] = [], steps: Recording["steps"] = []) => recording([
    { url: `${site}/`, body: html("<a href='/city/Paris'>Paris</a> <input> <button>Remove</button>") }, { url: `${site}/app.js`, body: "ask('/find?q='); show('/person/' + name)", type: "text/javascript", kind: "Script" },
    { url: `${site}/list?sort=name1`, body: "[]", type: "application/json" },
    { url: `${site}/find?q=Annika&sort=name1`, body: '{"query":"annika","found":["Annika Berg"]}', type: "application/json", at: 700 },
    { url: `${site}/find?q=Paris`, body: '{"found":3}', type: "application/json", at: 710 }, ...more,
  ], { steps: [key("Text", 1600, "Search"), key("Tab", 1800, "Remove Annika"), ...steps] });
  const r = open(typed());
  assert.deepEqual(r.asked["entered"], ["Annika"]);
  assert.ok("saved" in r.decide({ name: "keep" }));
  assert.doesNotMatch(r.disk(), /annika/i);
  const { capture, file } = r.saved();
  assert.deepEqual(capture.manifest.assets.map((a) => a.request!.query), [[], [], [["sort", null]], [["q", null]]]);
  assert.deepEqual(file.leftOut, [{ method: "GET", url: `${site}/find`, reason: "entered" }]);
  assert.equal(file.steps[1]!.after.kind === "focus" && file.steps[1]!.after.element!.name, null);

  const text = typed();
  const pasted = open({ ...text, steps: [{ ...text.steps[0]!, action: { kind: "key", key: "v", modifiers: ["Meta"] } }, text.steps[1]!] });
  assert.deepEqual(pasted.asked["entered"], ["Annika"]);

  const inPath = open(typed([{ url: `${site}/city/Paris`, body: "<p>", at: 720 }, { url: `${site}/person/Zoltan`, body: "<p>", at: 730 }], [key("Enter", 1900, "Remove", `${site}/person/Ildiko`)]));
  assert.deepEqual(inPath.asked["entered"], ["Annika", "Zoltan", "Ildiko"]);
  assert.ok("saved" in inPath.decide({ entered: "replace" }));
  assert.doesNotMatch(inPath.disk(), /annika|zoltan|ildiko/i);
});

test("the name of a function that an answer calls is nothing that somebody entered", () => {
  const body = 'cXcallB1({"found":3})';
  const r = open(recording([{ url: `${site}/`, body: html("Search<script>ask('/find')</script>") }, { url: `${site}/find?then=cXcallB1&q=Annika`, body, type: "text/javascript" }], { steps: [key("Text", 1005, "Search")] }));
  assert.deepEqual([r.asked, r.review.replaced], [{}, 0]);
  assert.ok("saved" in r.decide());
  const { capture } = r.saved();
  assert.equal(capture.read(capture.manifest.assets[1]!).toString(), body);
  assert.deepEqual(capture.manifest.assets[1]!.request!.query, [["then", null], ["q", null]]);
});

test("values of the page's own address are asked about, and stay open if left out", () => {
  const page = (query: string): Answer => ({ url: `${site}/${query}`, body: html("<h2 id='part-one'>One</h2>") });
  assert.deepEqual(open(recording([page("?from=letter&n=3#part-one")])).asked, { entered: ["letter"] });
  const r = open(recording([page("?from=letter&n=3#part-one")]));
  assert.ok("saved" in r.decide());
  assert.deepEqual(r.saved().file.start, { url: `${site}/`, query: [["from", null], ["n", "3"]], hash: "part-one" });
  const kept = open(recording([page("?from=letter")]));
  kept.decide({ entered: "keep" });
  assert.deepEqual(kept.saved().file.start.query, [["from", "letter"]]);
});

test("a name that no file explains is asked about and otherwise left open", () => {
  const steps = [key("Tab", 1500, "Hello"), key("Tab", 1600, "Hello Ildiko"), key("Tab", 1700, "HELLO 3")];
  const from = recording([{ url: `${site}/`, body: html("hello") }], { steps });
  const r = open(from);
  assert.deepEqual(r.asked, { name: ["Hello Ildiko"] });
  r.decide();
  assert.deepEqual(r.saved().file.steps.map((s) => s.after.kind === "focus" && s.after.element!.name), ["Hello", null, "HELLO 3"]);
  assert.ok(!r.disk().includes("Ildiko"));
});

test("answers without a usable content are listed with their reason", () => {
  const r = open(recording([
    { url: `${site}/`, body: html("") }, { url: `${site}/film-12345678/part?token=abcdef1234567890`, body: "x", type: "video/mp4", status: 206 }, { url: `${site}/big.zip`, body: "x", type: "application/zip", missing: "too-large" },
  ]));
  r.decide();
  assert.deepEqual(r.saved().file.leftOut.map((l) => [l.url, l.reason]), [[`${site}/{id}/part`, "partial"], [`${site}/big.zip`, "too-large"]]);
  assert.ok(!r.disk().includes("abcdef1234567890"));
});

test("somebody who is known to the site is refused", () => {
  const start: Answer = { url: `${site}/`, body: html("") };
  const cases: readonly (readonly Answer[])[] = [
    [{ ...start, ask: { cookie: "a=b" } }], [{ ...start, ask: { authorization: "Basic YTpi" } }], [{ ...start, raw: false }],
    [start, { url: `${site}/back?code=1&state=2`, kind: "Document" }], [start, { url: `${site}/back`, post: "SAMLResponse=PHNhbWw", kind: "Document" }],
  ];
  for (const answers of cases) assert.throws(() => open(recording(answers)), { name: "SignedInError" });
  assert.throws(() => open({ ...recording([start]), resources: [] }), { name: "ProtocolError" });
  assert.doesNotThrow(() => open(recording([start, { url: "https://maps.invalid/tiles?access_token=pk.sample1", body: "{}" }, { url: `${site}/r?code=1&state=2` }])));
});

test("a content without spaces is searched in no time, whatever it repeats", () => {
  const long = (text: string) => text.repeat(Math.ceil(1_000_000 / text.length));
  const shapes = ["a1b2c3d4", "ab.cd-ef_", "QUJDREVG+/0123", "a@b.", "eyJ-", "token", "+1234567890 ", " ", '<meta name="token" x="1" ', '<meta content="abcdefgh12" '].map(long);
  const from = performance.now();
  for (const text of shapes) for (const find of [handedTokens, ...Object.values(personalValues)]) find(text);
  // It takes a quarter of a second. With one pattern that begins again at every character, it takes many minutes.
  assert.ok(performance.now() - from < 5000);
  assert.deepEqual(personalValues.email(`${long("ab.cd-ef_")} jo.doe@sample.invalid, x@2x.png`), ["jo.doe@sample.invalid"]);
});

test("names are checked, and an existing recording is never replaced", () => {
  const from = recording([{ url: `${site}/`, body: html("") }]);
  const r = open(from);
  for (const name of ["", "../out", "A", "a b", ".."]) assert.deepEqual((r.decide({}, { name }) as { review: Review }).review.problem, "name-invalid");
  assert.ok("saved" in r.decide());
  assert.deepEqual((r.decide() as { review: Review }).review.problem, "name-taken");
  assert.throws(() => openRecording(r.folder, "../one"), /not the name/);
});

test("a value is found in every way of writing it, and the quick look never denies one that is there", () => {
  const value = 'Jörg "Joe" O/Neil & Söhne';
  const contents = [
    value, JSON.stringify({ value }), JSON.stringify({ value }).replaceAll("/", "\\/"), JSON.stringify({ value }).replace(/[^ -~]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`),
    `/find?q=${encodeURIComponent(value)}&x`, String(new URLSearchParams({ value })).replaceAll("%27", "'"), `<b title="Jörg &quot;Joe&quot; O/Neil &amp; Söhne">`,
  ];
  for (const text of contents) {
    const bytes = Buffer.from(text).toString("latin1");
    const pieces = new Pieces();
    pieces.add(bytes);
    assert.ok(finder(value).in(bytes) && pieces.mayHave(value), text);
    assert.ok(!finder(value).in(finder(value).replace(bytes)), text);
    assert.ok(!pieces.mayHave("Annika Berg"));
  }
  const word = finder("Berg");
  for (const text of ["Berg", "\\nBerg", "%20Berg", "«Berg»", "„Berg“", "Frau\u00a0Berg", "Frau\\u00a0Berg", "–Berg–", "a-Berg."]) assert.ok(word.in(Buffer.from(text).toString("latin1")), text);
  for (const text of ["Bergen", "Heidelberg", "xBerg", "berg", "üBerg", "Bergü"]) assert.ok(!word.in(Buffer.from(text).toString("latin1")), text);
  assert.ok(finder("Berg", { anyCase: true }).in("berg"));
  assert.ok(finder("Özil", { anyCase: true }).in(Buffer.from("özil").toString("latin1")));
  assert.deepEqual(["\xabBerg\xbb", "Berg\xfc"].map((b) => word.in(b, "latin1")), [true, false]);
});
