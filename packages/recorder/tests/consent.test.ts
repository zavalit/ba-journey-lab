import assert from "node:assert/strict";
import { test } from "node:test";
import { consentCookies, consentIn } from "../src/consent.ts";
import { published, written } from "./consents.ts";

const sixteen = Date.UTC(2026, 11, 31, 16, 42, 7, 300);
const midnight = Date.UTC(2026, 11, 31);

test("a consent is told by everything in it, and loses the time of the day", () => {
  // The sample in the description of the standard. Its time is one of a day.
  const own = consentIn(published)!;
  assert.deepEqual([own.length, own[0], own.slice(13)], [published.length, "C", published.slice(13)]);
  assert.equal(consentIn(own), own);
  assert.equal(consentIn(written({ at: sixteen })), written({ at: midnight }));
  assert.equal(consentIn(written({ at: midnight })), written({ at: midnight }));
  // More vendors than a number has bits, single ones and ranges of them.
  for (const vendors of [1500, [[3, 3], [7, 900]]] as const) assert.equal(consentIn(written({ at: sixteen, vendors })), written({ at: midnight, vendors }));
});

test("nothing else counts as a consent", () => {
  const good = written({ at: midnight });
  const [first, ...others] = good.split(".") as [string, string, string];
  const refused = {
    "a token": "C9f8e7d6c5b4a39281706Zk3x9Qp7Lm2Vt8Rw5Ny1", "a token as long": `C${"Zk3x9Qp7Lm2Vt8Rw5Ny1".repeat(20)}`, "another version": `B${good.slice(1)}`,
    "one that is cut": first.slice(0, -8), "one with more behind it": `${first}Zk3x9Qp7`, "one with more in the filling": `${first.slice(0, -1)}B`,
    "a token as a part": `${first}.Zk3x9Qp7Lm2Vt8Rw5Ny1`, "a part that is there twice": [first, others[0], others[0]].join("."), "text around it": `id=${good}`,
    "a time to come": written({ at: Date.now() + 3 * 864e5 }), "a time before the standard": written({ at: Date.UTC(2015, 0) }), "a range that ends before it begins": written({ at: midnight, vendors: [[9, 3]] }),
    nothing: "", letters: "Consent",
  };
  for (const [what, value] of Object.entries(refused)) assert.equal(consentIn(value), null, what);
  // The first letter of a token is that of a consent now and then. The rest never fits by chance.
  let state = 7;
  const digit = () => "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"[(state = (state * 48271) % 2147483647) % 64];
  for (let i = 0; i < 50_000; i += 1) assert.equal(consentIn(`C${Array.from({ length: 40 + (i % 60) }, digit).join("")}`), null);
});

test("of all cookies only one that is a consent is kept, without its end", () => {
  const [sent, kept] = [written({ at: sixteen }), written({ at: midnight })];
  assert.deepEqual(consentCookies([
    `sid=9f8e7d6c5b4a39281706; Path=/`, `choice=${sent}; Domain=.sample.invalid; Path=/; Expires=Fri, 31 Dec 2100 10:00:00 GMT; Max-Age=900; Secure; SameSite=None; Priority=High`,
    `quoted="${sent}"`, `hidden=${sent}; HttpOnly`, `over=${sent}; Max-Age=0`, `past=${sent}; expires=Thu, 01 Jan 1970 00:00:00 GMT`, `v9f8e7d6c5b4a39281706=${sent}`, `both=${sent}|9f8e7d6c5b4a39281706`, "",
  ].join("\n")), [`choice=${kept}; Domain=.sample.invalid; Path=/; Secure; SameSite=None`, `quoted=${kept}`]);
});
