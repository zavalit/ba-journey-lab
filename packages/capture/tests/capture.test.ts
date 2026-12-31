import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { CaptureError, assetPath, decodeHar, findLeaks, inventory, loginTraces, looksRandom, mismatches, openCapture, requirePage, sanitize, sessionSecrets, shapeOf, within, writeCapture } from "../src/index.ts";

type Part = { url: string; body?: string; mime?: string; method?: string; status?: number; base64?: boolean; headers?: [string, string][]; size?: number };
const har = (parts: Part[]): string =>
  JSON.stringify({ log: { entries: parts.map((p) => ({
    startedDateTime: "2026-01-02T03:04:05Z",
    request: { method: p.method ?? "GET", url: p.url, headers: (p.headers ?? []).map(([name, value]) => ({ name, value })) },
    response: { status: p.status ?? 200, headers: [{ name: "Set-Cookie", value: "sid=planted-cookie" }, { name: "Content-Type", value: p.mime ?? "text/html" }],
      content: { mimeType: p.mime ?? "text/html", size: p.size ?? Buffer.byteLength(p.body ?? ""), ...(p.body === undefined ? {} : { text: p.body }), ...(p.base64 ? { encoding: "base64" } : {}) } },
  })) } });
const options = { id: "sample", page: "https://app.invalid/", staticHosts: ["app.invalid"], apiHosts: ["api.invalid"] };
const page: Part = { url: "https://app.invalid/pd/?code=planted-code-1", body: "<script src='./a.js'></script>" };
const person: Part = { url: "https://api.invalid/v1/person/955X000111", mime: "application/json", body: '{"name":"Planted Person","age":41}' };
const everything = (s: ReturnType<typeof sanitize>) => new Map([...s.files, ["manifest.json", Buffer.from(JSON.stringify(s.manifest))]]);

test("planted session values never reach the output", () => {
  const entries = decodeHar(har([{ ...page, headers: [["Authorization", "Bearer planted-token"], ["Cookie", "planted=1"]] }, person]));
  const result = sanitize(entries, options);
  const output = [...everything(result).values()].map(String).join("\n");
  assert.doesNotMatch(output, /planted|Planted|955X000111/);
  assert.equal(result.manifest.endpoints[0]?.url, "https://api.invalid/v1/person/{id}");
  assert.deepEqual(findLeaks(entries, everything(result), options.apiHosts), []);
});

test("the leak check catches a value that a document or data file repeats", () => {
  const entries = decodeHar(har([{ ...page, body: "<p>Planted Person</p>" }, person]));
  const leaks = findLeaks(entries, everything(sanitize(entries, options)), options.apiHosts);
  assert.equal(leaks[0]?.severity, "blocking");
  assert.doesNotMatch(JSON.stringify(leaks), /Planted Person/);
});

test("a response value in a shared script is explained, a sign-in code is not", () => {
  const script = (body: string): Part => ({ url: "https://app.invalid/a.js", mime: "application/javascript", body });
  const check = (body: string) => {
    const entries = decodeHar(har([page, person, script(body)]));
    return findLeaks(entries, everything(sanitize(entries, options)), options.apiHosts).map((l) => l.severity);
  };
  assert.deepEqual(check('"Planted Person"'), ["explained"]);
  assert.deepEqual(check('"planted-code-1"'), ["blocking"]);
});

test("addresses that leave their directory are refused", () => {
  for (const url of ["https://app.invalid/a/%2e%2e%2f%2e%2e%2fetc/x.js", "https://app.invalid/a%5c..%5cx.js", "https://app.invalid/%00.js"])
    assert.throws(() => assetPath(new URL(url)), CaptureError, url);
  assert.throws(() => within("/lab/capture", "../other/file"), CaptureError);
  assert.throws(() => within("/lab/capture", "/etc/passwd"), CaptureError);
});

test("a truncated or malformed HAR fails without quoting its content", () => {
  const whole = har([page, person]);
  for (const broken of [whole.slice(0, -40), '{"log":{"entries":[{"secret":"Planted"}]}}'])
    assert.throws(() => decodeHar(broken), (e: Error) => e instanceof CaptureError && !/lanted/.test(e.message));
});

test("missing bodies, failures, preflights and foreign hosts are listed, not stored", () => {
  const result = sanitize(decodeHar(har([
    { url: "https://app.invalid/gone.js", mime: "application/javascript", size: 10 },
    { url: "https://app.invalid/404.js", mime: "application/javascript", status: 404, body: "x" },
    { url: "https://api.invalid/x", method: "OPTIONS" },
    { url: "https://tracker.invalid/t.js", mime: "application/javascript", body: "x" },
  ])), options);
  assert.deepEqual(result.manifest.excluded.map((e) => e.reason), ["missing-body", "not-successful", "preflight", "host-not-allowed"]);
  assert.equal(result.files.size, 0);
});

test("binary bodies survive and digests detect a later change", () => {
  const bytes = Buffer.from([0, 255, 128, 10]);
  const { manifest, files } = sanitize(decodeHar(har([{ url: "https://app.invalid/f.woff2", mime: "font/woff2", body: bytes.toString("base64"), base64: true, size: 4 }])), options);
  const directory = path.join(mkdtempSync(path.join(tmpdir(), "ba-lab-")), "c");
  writeCapture(directory, manifest, files);
  const capture = openCapture(directory);
  assert.deepEqual(capture.read(manifest.assets[0]!), bytes);
  assert.throws(() => writeCapture(directory, manifest, files), CaptureError);
  const file = path.join(directory, manifest.assets[0]!.path);
  assert.throws(() => writeFileSync(file, "x"), { code: "EACCES" });
  chmodSync(file, 0o644);
  writeFileSync(file, "x");
  assert.throws(() => openCapture(directory), /Changed file/);
});

test("the inventory names chunks a loader refers to and the capture lacks", () => {
  const js = "application/javascript";
  const { manifest, files } = sanitize(decodeHar(har([
    page,
    { url: "https://app.invalid/pd/a.js", mime: js, body: 'import{x}from"./b.js";l([["p-0123abcd",[[1,"t"]]],["p-4567cdef",[[1,"u"]]]])' },
    { url: "https://app.invalid/pd/p-0123abcd.entry.js", mime: js, body: "1" },
  ])), options);
  const capture = { directory: "", manifest, read: (a: { path: string }) => files.get(a.path)! };
  assert.deepEqual(inventory(capture).missing.map((m) => m.url), ["https://app.invalid/pd/b.js", "https://app.invalid/pd/p-4567cdef.entry.js"]);
});

test("shapes keep names and types, and mark names that look like data", () => {
  const { shape, reviewKeys } = shapeOf({ list: [{ a: 1 }, { a: null, b: "x" }], "person-12345": true });
  assert.deepEqual(reviewKeys, ["$.<dynamic>"]);
  assert.doesNotMatch(JSON.stringify(shape), /12345|"x"/);
  assert.deepEqual(shapeOf([{ a: "x", b: [1, 2] }, { a: "y", b: [] }]).shape, {
    kind: "array",
    items: { kind: "object", fields: { a: { shape: { kind: "string" }, optional: false }, b: { shape: { kind: "array", items: { kind: "number" } }, optional: false } } },
  });
  assert.deepEqual(mismatches({ list: [{ a: null }], "<dynamic>": false }, shape), []);
  assert.deepEqual(mismatches({ list: [{ a: "1", c: 1 }], "<dynamic>": false }, shape), ["$.list[0].c: not in the observed shape", "$.list[0].a: no alternative fits"]);
});

test("a value that coincides with an API name is explained, any other value in the manifest is not", () => {
  const typed: Part = { url: "https://api.invalid/v1/office", mime: "application/json", body: '{"type":"office","city":"Plantedville"}' };
  const entries = decodeHar(har([typed]));
  const result = sanitize(entries, options);
  assert.deepEqual(findLeaks(entries, everything(result), options.apiHosts).map((l) => [l.source, l.severity]), [["entry 0 /v1/office $.type", "explained"]]);
  const spoiled = new Map([["manifest.json", Buffer.from("Plantedville")]]);
  assert.equal(findLeaks(entries, spoiled, options.apiHosts)[0]?.severity, "blocking");
});

/** Where the leak check finds something when a data file contains `body`. */
const inDataFile = (parts: Part[], body: string, publicText = "", signedOut = false) => {
  const entries = decodeHar(har([...parts, { url: "https://app.invalid/config.json", mime: "application/json", body }]));
  const files = new Map([["config.json", Buffer.from(body)]]);
  return findLeaks(entries, files, options.apiHosts, { publicText, signedOut, names: ["from-page"] }).map((l) => `${l.source}: ${l.severity}`);
};

test("parameters that name an application or a page may recur, sign-in values and identifiers may not", () => {
  const login = (query: string): Part[] => [{ url: `https://sso.invalid/auth?${query}` }];
  for (const query of ["client_id=profile-app", "scope=profile-app", "from-page=profile-app", "from-page=profile-app&from=profile-app"])
    assert.deepEqual(inDataFile(login(query), "profile-app"), [], query);
  for (const name of ["code", "state", "session_state", "nonce", "unknown"])
    assert.deepEqual(inDataFile(login(`${name}=planted-value`), "planted-value"), [`entry 0 query ${name}: blocking`]);
  assert.deepEqual(inDataFile(login("from-page=955X000111"), "955X000111"), ["entry 0 query from-page: blocking"]);
  assert.deepEqual(inDataFile(login("v=1.20.3"), "1.20.3"), ["entry 0 query v: blocking"]);
});

test("an address inside a query is judged by its parts", () => {
  const redirect = (target: string): Part[] => [{ url: `https://sso.invalid/auth?redirect_uri=${encodeURIComponent(target)}` }];
  assert.deepEqual(inDataFile(redirect("https://app.invalid/back"), "https://app.invalid/back"), []);
  assert.deepEqual(inDataFile(redirect("https://app.invalid/back?code=planted-code"), "planted-code"), ["entry 0 query redirect_uri query code: blocking"]);
  assert.deepEqual(inDataFile(redirect("https://app.invalid/person/955X000111"), "955X000111"), ["entry 0 query redirect_uri path identifier: blocking"]);
  assert.deepEqual(inDataFile(redirect("https://app.invalid/back#id_token=planted"), "id_token=planted"), ["entry 0 query redirect_uri fragment: blocking"]);
});

test("a kind of record is a name, the same field among its attributes is not", () => {
  const record = (body: object, mime = "application/vnd.api+json"): Part[] => [{ url: "https://api.invalid/v1/entries", mime, body: JSON.stringify(body) }];
  const linked = { data: [{ id: "1", type: "Entry", relationships: { job: { data: { id: "2", type: "Beruf" } } } }] };
  assert.deepEqual(inDataFile(record(linked), "Beruf Entry"), []);
  assert.equal(inDataFile(record(linked, "application/json"), "Beruf Entry").length, 2);
  const personal = { data: { id: "1", type: "Entry", attributes: { contact: { id: "3", type: "Planted" } } } };
  assert.deepEqual(inDataFile(record(personal), "Planted"), ["entry 0 /v1/entries $.data.attributes.contact.type: blocking"]);
});

test("a whole word recorded signed out is explained, a part of one, an identifier and a secret are not", () => {
  const text = "Kindergeld beantragen, Annahme, 12345, planted-code-1";
  const answer = (value: string): Part[] => [{ url: "https://api.invalid/v1/group", mime: "application/json", body: JSON.stringify({ name: value }) }];
  assert.deepEqual(inDataFile(answer("Kindergeld"), "Kindergeld", text), ["entry 0 /v1/group $.name: explained"]);
  assert.deepEqual(inDataFile(answer("Kindergeld"), "Kindergeld"), ["entry 0 /v1/group $.name: blocking"]);
  for (const value of ["Anna", "12345"]) assert.deepEqual(inDataFile(answer(value), value, text), ["entry 0 /v1/group $.name: blocking"]);
  assert.deepEqual(inDataFile([page], "planted-code-1", text), ["entry 0 query code: blocking"]);
});

test("a recording of another page is refused and names the pages it has", () => {
  const { manifest } = sanitize(decodeHar(har([page, person])), options);
  assert.throws(() => requirePage(manifest), (e: Error) => e instanceof CaptureError && /does not contain https:\/\/app\.invalid\/\n/.test(e.message) && /https:\/\/app\.invalid\/pd\//.test(e.message) && !/planted/.test(e.message));
  assert.doesNotThrow(() => requirePage({ ...manifest, source: { ...manifest.source, page: "https://app.invalid/pd/" } }));
});

test("addresses of a signed-out page are explained, its API answers and cookies still block", () => {
  const video: Part = { url: "https://video.invalid/watch/9f8e7d6c1234?video-id=planted-video" };
  assert.deepEqual(inDataFile([video], "9f8e7d6c1234 planted-video").map((l) => l.split(": ")[1]), ["blocking", "blocking"]);
  assert.deepEqual(inDataFile([video], "9f8e7d6c1234 planted-video", "", true).map((l) => l.split(": ")[1]), ["explained", "explained"]);
  const answer: Part = { url: "https://api.invalid/v1/notice", mime: "application/json", body: '{"text":"planted-answer"}' };
  assert.deepEqual(inDataFile([answer], "planted-answer sid=planted-cookie", "", true).map((l) => l.split(": ")[0]), ["entry 0 header set-cookie", "entry 0 header set-cookie sid", "entry 0 /v1/notice $.text"]);
});

test("every single cookie and credential counts as a secret, an ordinary setting does not", () => {
  const secrets = (headers: [string, string][]) => [...sessionSecrets(decodeHar(har([{ url: "https://app.invalid/", headers }]))).keys()].filter((v) => v !== "planted-cookie");
  assert.deepEqual(secrets([["Cookie", "theme=dark-colours; id=a1b2c3d4e5f6a7; PHPSESSID=abcdefgh; visit=1; q=%C3%BC1b2c3d4e5"]]), ["a1b2c3d4e5f6a7", "abcdefgh", "%C3%BC1b2c3d4e5", "ü1b2c3d4e5"]);
  assert.deepEqual(secrets([["Authorization", "Bearer planted.token"], ["X-CSRF-Token", "planted-csrf"]]), ["planted.token", "planted-csrf"]);
  assert.deepEqual(inDataFile([{ url: "https://app.invalid/x", headers: [["Cookie", "theme=dark; id=a1b2c3d4e5f6a7"]] }], "a1b2c3d4e5f6a7"), ["entry 0 header cookie id: blocking"]);
  const twice = decodeHar(JSON.stringify({ log: { entries: [{ startedDateTime: "", request: { method: "GET", url: "https://app.invalid/" },
    response: { status: 200, content: {}, headers: [{ name: "Set-Cookie", value: "one=1a2b3c4d5e6f; Path=/" }, { name: "Set-Cookie", value: "two=6f5e4d3c2b1a" }] } }] } }));
  assert.deepEqual([...sessionSecrets(twice).keys()], ["1a2b3c4d5e6f", "6f5e4d3c2b1a"]);
});

test("random values are told from words, versions and dates", () => {
  for (const value of ["9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d", "GA1.2.1234567890.1690000000", "1a2b3c4d5e6f", "eyJhbGciOiJIUzI1NiJ9", "id-7f8a9b7c6d5e4f"]) assert.equal(looksRandom(value), true, value);
  for (const value of ["accepted-all-cookies", "color-primary-500", "1.20.3", "2026-12-31T10:00", "Krankenversicherungsbeitrag", "de-DE", "", "12345678"]) assert.equal(looksRandom(value), false, value);
});

test("of somebody signed out, every answer stays, one for each request", () => {
  const list = (query: string, body: string, more: Partial<Part> = {}): Part => ({ url: `https://api.invalid/list?${query}`, mime: "application/json", body, ...more });
  const entries = decodeHar(har([
    list("q=1", "[1]"), list("q=2", "[2]"), list("q=1", "[1]"), list("q=1", "[3]"), list("q=1", "[1]", { method: "POST" }),
    { url: "https://app.invalid/a%2Fb/../Old.PNG", status: 302, body: "", size: 0 }, list("t=9", "x", { method: "OPTIONS" }), { url: "https://app.invalid/lost.js", size: 5 },
  ]));
  const { manifest, files } = sanitize(entries, { ...options, originals: (url) => [...url.searchParams].map(([k, v]) => [k, v === "2" ? null : v]) });
  assert.deepEqual(manifest.assets.map((a) => [a.url, a.request?.method, a.request?.query, a.status]), [
    ["https://api.invalid/list", "GET", [["q", "1"]], 200], ["https://api.invalid/list", "GET", [["q", null]], 200], ["https://api.invalid/list", "GET", [["q", "1"]], 200],
    ["https://api.invalid/list", "POST", [["q", "1"]], 200], ["https://app.invalid/Old.PNG", "GET", [], 302],
  ]);
  assert.deepEqual(manifest.excluded.map((e) => e.reason), ["duplicate", "preflight", "missing-body"]);
  assert.deepEqual([...files.values()].map(String), ["[1]", "[2]", "[3]", ""]);
  for (const file of files.keys()) assert.match(file, /^assets\/[0-9a-f]{16}(-[\w-]+)?(\.png)?$/);
});

test("a recording with traces of a login cannot pass as signed out", () => {
  const cases: [Part, string][] = [
    [page, "entry 0 query code"], [{ url: "https://sso.invalid/auth" }, "entry 0 request to a login server"], [person, "entry 0 API address of a single record"],
    [{ url: "https://app.invalid/", headers: [["Authorization", "planted"]] }, "entry 0 header authorization"],
  ];
  for (const [part, trace] of cases) {
    const entries = decodeHar(har([part]));
    assert.deepEqual(loginTraces(entries, options.apiHosts), [trace]);
    assert.throws(() => findLeaks(entries, new Map(), options.apiHosts, { signedOut: true }), CaptureError);
  }
  assert.deepEqual(loginTraces(decodeHar(har([{ url: "https://app.invalid/a.js?v=1" }])), options.apiHosts), []);
});

test("the inventory resolves references against the base address of a document", () => {
  const { manifest, files } = sanitize(decodeHar(har([
    { url: "https://app.invalid/shop/pd/cart", body: '<base href="/shop/"><script src="main.js"></script><script src="gone.js"></script>' },
    { url: "https://app.invalid/shop/main.js", mime: "application/javascript", body: "1" },
  ])), options);
  const capture = { directory: "", manifest, read: (a: { path: string }) => files.get(a.path)! };
  assert.deepEqual(inventory(capture).missing.map((m) => m.url), ["https://app.invalid/shop/gone.js"]);
});
