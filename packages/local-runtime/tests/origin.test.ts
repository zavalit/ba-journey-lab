import assert from "node:assert/strict";
import test from "node:test";
import type { Fixture, Seed } from "@ba-lab/fixtures";
import type { Experience } from "../src/experience.ts";
import { stopsOf } from "../src/origin.ts";
import { preparationOf } from "../src/preparation.ts";
import { unanswered } from "../src/routing.ts";

const start = "https://www.sample.invalid/page?from=sample";
const cookie = (name: string, domain: string) => ({ name, value: "v", domain, path: "/" });
const seed = (...cookies: Seed["cookies"]): Seed => ({
  storage: [{ origin: "https://app.sample.invalid", sessionStorage: { a: "1" } }, { origin: "https://www.sample.invalid", sessionStorage: { b: "2" } }], cookies,
});

test("the way in passes each origin with a session, and each cookie is set where a browser accepts it", () => {
  assert.deepEqual(stopsOf(seed(cookie("all", ".sample.invalid"), cookie("own", "www.sample.invalid")), start), [
    { url: "https://app.sample.invalid/__ba-lab-seed", sessionStorage: { a: "1" }, cookies: ["all=v; Path=/; SameSite=Lax; Domain=.sample.invalid"] },
    { url: "https://www.sample.invalid/__ba-lab-seed", sessionStorage: { b: "2" }, cookies: ["own=v; Path=/; SameSite=Lax"] },
  ]);
  // Without a session there is still one stop, because every session has to reset the fixture.
  assert.deepEqual(stopsOf(null, start), [{ url: "https://www.sample.invalid/__ba-lab-seed", sessionStorage: {}, cookies: [] }]);
  for (const domain of ["other.invalid", ".other.invalid", "sample.invalid", ".ample.invalid"]) assert.throws(() => stopsOf(seed(cookie("lost", domain)), start), /No origin of the fixture may set the cookie lost/);
});

test("an unanswered request is listed once", () => {
  const seen = (outcome: "asset" | "api" | "boundary" | "no-local-answer", url: string) => ({ outcome, method: "GET", url, type: "empty" });
  assert.deepEqual(unanswered([seen("asset", "a"), seen("no-local-answer", "b"), seen("api", "c"), seen("no-local-answer", "b"), seen("boundary", "b")]), [
    { outcome: "no-local-answer", method: "GET", url: "b" }, { outcome: "boundary", method: "GET", url: "b" },
  ]);
});

const fixture = (): Fixture => ({ name: "only", condition: "", seed: null, routes: [] });
const experience: Experience = {
  id: "S01", title: "Sample", capture: null, supplements: [], startUrl: start, request: "Record it first.",
  browser: { locale: "en-US", timezone: "UTC", viewport: { width: 800, height: 600 } }, fixtures: { only: fixture }, defaultFixture: "only",
};

test("a suite is told about wrong options before anything starts, and about a missing capture instead of an empty page", async () => {
  const { create } = preparationOf(experience);
  assert.throws(() => create({ options: { fixtures: "only" } }), /Unknown option of S01: fixtures/);
  assert.throws(() => create({ options: { fixture: "other" } }), /Unknown fixture other\. Available: only/);
  assert.throws(() => create({ options: { fixture: "toString" } }), /Unknown fixture toString/);
  assert.throws(() => create({ options: { startUrl: 1 } }), /startUrl must be a text/);
  assert.throws(() => create({ options: { startUrl: "/page" } }), /startUrl is not an address/);
  const outcome = await create({ options: {} })({ artifacts: { path: "" } }, () => assert.fail("nothing is provided"));
  assert.match(outcome.kind === "not-provided" ? outcome.error.message : outcome.kind, /no capture on this machine\. Record it first/);
});
