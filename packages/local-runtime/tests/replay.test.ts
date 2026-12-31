import type { Asset, Capture, Query } from "@ba-lab/capture";
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, replayOf } from "../src/index.ts";

const replaying = (...assets: readonly (readonly [url: string, sha256: string, method?: string, query?: Query])[]) => {
  const replay = replayOf({ manifest: { assets: assets.map(([url, sha256, method, query]) => ({ url, sha256, ...(method && { request: { method, query: query ?? [] } }) }) as Asset) } as unknown as Capture["manifest"] });
  return (url: string, method = "GET") => {
    const decision = decide(replay, [], { method, url: new URL(url), body: null }, false);
    return decision.kind === "asset" ? decision.asset.sha256 : decision.kind;
  };
};

test("a file of a capture answers its address whatever the query, and only GET", () => {
  const ask = replaying(["https://a.invalid/app.js", "app"]);
  assert.deepEqual([ask("https://a.invalid/app.js?v=9"), ask("https://a.invalid/app.js"), ask("https://a.invalid/app.js", "POST")], ["app", "app", "blocked"]);
});

test("a recorded request is told apart by method and query, and a value that was not written fits any", () => {
  const list = "https://a.invalid/list";
  const ask = replaying([list, "one", "GET", [["q", "1"], ["n", "5"]]], [list, "any", "GET", [["q", null], ["n", "5"]]], [list, "sent", "POST"]);
  assert.equal(ask(`${list}?q=1&n=5`), "one");
  assert.equal(ask(`${list}?n=5&q=1`), "one");
  assert.equal(ask(`${list}?q=7&n=5`), "any");
  assert.equal(ask(`${list}?q=1`), "blocked");
  assert.equal(ask(`${list}?q=1&n=6`), "blocked");
  assert.equal(ask(list, "POST"), "sent");
});

test("different answers to the same request come in their order, and the last one stays", () => {
  const ask = replaying(["https://a.invalid/state", "first", "GET"], ["https://a.invalid/other", "other", "GET"], ["https://a.invalid/state", "second", "GET"]);
  assert.deepEqual(["state", "other", "state", "state", "other"].map((name) => ask(`https://a.invalid/${name}`)), ["first", "other", "second", "second", "other"]);
});
