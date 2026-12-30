import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { mismatches, openCapture } from "@ba-lab/capture";
import { answerFor, fictionalPerson, profileFixtures, publicFixtures, type Fixture } from "../src/index.ts";

test("every call creates independent fixture data", () => {
  const objects = (value: unknown, into = new Set<object>()): Set<object> => {
    if (typeof value === "object" && value !== null) {
      into.add(value);
      Object.values(value).forEach((v) => objects(v, into));
    }
    return into;
  };
  for (const create of Object.values(profileFixtures)) {
    const first = objects(create().routes);
    assert.deepEqual([...objects(create().routes)].filter((o) => first.has(o)), []);
  }
});

test("the session is fictional, unsigned and consistent with its cookie", () => {
  const seed = profileFixtures["profile-empty"]!().seed!(Date.UTC(2026, 0, 1));
  assert.deepEqual(seed.storage.map((s) => s.origin), ["https://web.arbeitsagentur.de", "https://www.arbeitsagentur.de"]);
  const user = JSON.parse(Object.entries(seed.storage[0]!.sessionStorage).find(([k]) => k.startsWith("oidc.user:"))![1]) as { access_token: string };
  const [header, claims, signature] = user.access_token.split(".");
  const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString()) as Record<string, unknown>;
  assert.equal(read(header!)["alg"], "none");
  assert.equal(signature, "local-fixture");
  assert.equal(read(claims!)["acting-profile-name"], fictionalPerson.name);
  assert.equal(seed.cookies.find((c) => c.name === "BA-SessionId")!.value, read(claims!)["sid"]);
});

test("query keys tell two uses of one address apart", () => {
  const routes = [{ method: "GET", url: "https://a.invalid/p/{id}", queryKeys: ["x"], answer: { status: 200, body: 1 } }, { method: "GET", url: "https://a.invalid/p/{id}", queryKeys: ["y"], answer: { status: 200, body: 2 } }];
  const ask = (u: string, method = "GET") => answerFor(routes, { method, url: new URL(u), body: null })?.body;
  assert.equal(ask("https://a.invalid/p/7?y=1"), 2);
  assert.equal(ask("https://a.invalid/p/7"), undefined);
  assert.equal(ask("https://a.invalid/p/7/q?y=1"), undefined);
  assert.equal(ask("https://a.invalid/p/7?x=1", "POST"), undefined);
});

test("a saved entry can be read back, and a new fixture does not contain it", () => {
  const address = "https://rest.arbeitsagentur.de/vermittlung/oalo-service/pd/v1/lebenslaufeintraege";
  const ask = (fixture: Fixture, method: string, path = "", body: object | null = null) => answerFor(fixture.routes, { method, url: new URL(address + path), body: body && JSON.stringify(body) });
  const create = profileFixtures["profile-empty"]!;
  const first = create();
  assert.deepEqual(ask(first, "GET")?.body, []);
  assert.equal(ask(first, "POST", "/berufspraxis", { zeitraumVon: "2024-01-01", beruf: "Beispiel" })?.status, 200);
  assert.deepEqual(ask(first, "GET")?.body, [{ zeitraumVon: "2024-01-01", beruf: "Beispiel", id: "local-1", typ: "BERUFSPRAXIS", abschlussart: undefined, uebermittelt: false }]);
  assert.equal(ask(first, "PATCH", "/berufspraxis/local-1", { beruf: "Anderes" })?.status, 200);
  assert.equal((ask(first, "GET")?.body as { beruf: string }[])[0]?.beruf, "Anderes");
  assert.deepEqual(ask(create(), "GET")?.body, []);
  assert.equal(ask(first, "DELETE", "/local-1")?.status, 200);
  assert.deepEqual(ask(first, "GET")?.body, []);
  // Submitting the whole list to the BA has no local answer.
  assert.equal(ask(first, "POST", "/uebermittlung", {}), undefined);
});

/** Saving and suggestions were never recorded. These addresses come from the original code, see cv.ts. */
const fromCode = /\/oalo-service\/pd\/v1\/lebenslaufeintraege\/\{id\}|\/kataloge-service\//;
const observed = (...ids: string[]) => ids.map((id) => fileURLToPath(new URL(`../../../.private/captures/${id}`, import.meta.url))).filter((d) => existsSync(path.join(d, "manifest.json"))).flatMap((d) => openCapture(d).manifest.endpoints);
const journeys = { A01: [profileFixtures, observed("a01-profile-2026-12-30", "a01-cv"), 30], P01: [publicFixtures, observed("p01-guidance"), 2] } as const;
for (const [journey, [fixtures, endpoints, expected]] of Object.entries(journeys))
  test(`${journey}: answers have the field names and types observed in the reviewed captures`, { skip: endpoints.length === 0 && "no capture on this machine" }, () => {
    const addresses = new Set(endpoints.map((e) => `${e.method} ${e.url}`));
    assert.ok(endpoints.length >= expected, "all captures of the journey are present");
    for (const [name, create] of Object.entries(fixtures)) {
      const { routes } = create();
      for (const route of routes)
        if (!fromCode.test(route.url)) assert.ok(addresses.has(`${route.method} ${route.url}`), `${name}: ${route.method} ${route.url} was never observed`);
      for (const e of endpoints) {
        const url = new URL(e.url.replaceAll("{id}", "1").replace("%7Bid%7D", "1"));
        for (const k of e.queryKeys) url.searchParams.set(k, "x");
        const answer = answerFor(routes, { method: e.method, url, body: null });
        assert.equal(answer?.status, e.status, `${name}: ${e.method} ${e.url}`);
        if (!e.response) continue;
        // Two recordings may have seen different parts of the same answer, so one of them has to fit.
        const seen = endpoints.filter((o) => o.method === e.method && o.url === e.url && o.queryKeys.join() === e.queryKeys.join() && o.response);
        const found = seen.map((o) => mismatches(answer?.body, o.response!));
        assert.ok(found.some((m) => m.length === 0), `${name}: ${e.url} ${JSON.stringify(found)}`);
      }
    }
  });
