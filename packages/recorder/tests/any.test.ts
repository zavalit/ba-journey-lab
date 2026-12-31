import assert from "node:assert/strict";
import { test } from "node:test";
import { compose } from "../src/compose.ts";
import { examine, questionsOf } from "../src/examine.ts";
import type { Recording } from "../src/index.ts";
import { written } from "./consents.ts";

/** The same numbers in every run. */
let seed = 1;
const random = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = <T>(of: readonly T[]): T => of[Math.floor(random() * of.length)]!;
const several = <T>(most: number, make: () => T): readonly T[] => Array.from({ length: Math.floor(random() * (most + 1)) }, make);

const sid = "9f8e7d6c5b4a39281706";
const consents = [written({ at: Date.UTC(2026, 11, 31, 16, 42) }), written({ at: Date.UTC(2026, 11, 31) })];
const values = ["Zoltan", "zoltan", "Berlin Mitte", "35799301", "/tags/try.asp", "try.asp", "tags", "sample.invalid", "a=b", "x&y", "a+b", "a%20b", "%", "XXX", "xXx-00", "00-xx", "Gr\u00fc\u00dfe", "jo@doe.example", "Zoltan/Berlin", "0170 1234567", '{"a":"Zoltan"}', "https://other.invalid/x?q=Zoltan", sid, "8CU507GON99aa", ...consents];
const encoded = (value: string): string => pick([encodeURIComponent, (v: string) => encodeURIComponent(encodeURIComponent(v)), (v: string) => encodeURIComponent(v).toLowerCase(), (v: string) => encodeURIComponent(v).replaceAll("%20", "+")])(value);
const address = (host = pick(["sample.invalid", "other.invalid", "berlin.invalid", "35799301.other.invalid", `${sid}.other.invalid`])): string => {
  const query = several(3, () => `${pick(["q", "id", encoded(pick(values))])}=${encoded(pick(values))}`).join("&");
  return `https://${host}/${several(3, () => pick(["tags", "item", "a.js", "100%", encoded(pick(values))])).join("/")}${query && `?${query}`}${random() < 0.15 ? `#${encoded(pick(values))}` : ""}`;
};
const text = (): string => several(4, () => { const v = pick(values); return pick([v, JSON.stringify(v), encoded(v), `href="${address()}"`]); }).join(" ");
const target = (): string => pick([address(), `/${encoded(pick(values))}`, `//other.invalid/${encoded(pick(values))}`, "http://[broken", `${address()}%zz`]);
const element = () => ({ role: "button", name: pick(values), states: {}, within: [{ role: "main", name: pick(["", ...values]) }], position: null });

function anyRecording(): Recording {
  const page = address("sample.invalid");
  return {
    page, environment: { userAgent: "Mozilla/5.0 Chrome/143.0", language: "en", timezone: "UTC", viewport: { width: 800, height: 600 }, scaleFactor: 1 },
    storage: several(1, () => pick(values)),
    steps: several(2, () => {
      const url = pick([page, address(), "about:blank"]);
      return {
        atMs: 1000 + Math.floor(random() * 60), url, before: element(), action: pick([{ kind: "key", key: pick(["Tab", "Text"]), modifiers: [] }, { kind: "click", target: element() }] as const),
        after: pick([{ kind: "document-left" }, { kind: "focus", element: element(), sameElement: false, url: pick([url, address()]), dialogs: [] }] as const),
      };
    }),
    resources: [page, ...several(5, address)].map((url, i) => {
      const type = i ? pick(["text/html", "application/json", "text/javascript", "image/png"]) : "text/html";
      const redirect = i > 0 && random() < 0.3;
      const body = Buffer.from(redirect ? "" : text());
      const headers = { "content-type": type, ...(random() < 0.3 && { "cache-control": "public, max-age=3600" }), ...(redirect && { location: target() }), ...(random() < 0.2 && { "set-cookie": `sid=${pick([sid, "8CU507GON99aa", ...consents])}; Path=/` }) };
      return {
        body: body.length ? body : null,
        resource: {
          type: "resource", id: i + 1, startedAtMs: 1000 + i * 10, kind: i ? pick(["Fetch", "Script", "Document"]) : "Document", size: body.length, rawHeaders: true, encoding: body.length ? "base64" : null,
          request: { method: "GET", url, headers: {}, body: pick([null, JSON.stringify({ a: pick(values) })]) }, response: { status: redirect ? 302 : 200, mimeType: type, headers },
        },
      } as const;
    }),
  };
}

// `compose` looks through its own result and throws if something refused is still in it.
test("whatever an address, a redirect or a content is made of, a recording can be saved without what was refused", () => {
  let saved = 0;
  for (let i = 0; i < 1500; i += 1) {
    const from = seed;
    try {
      const examined = examine(anyRecording());
      const answers = Object.fromEntries(questionsOf(examined).map(({ kind, choices }) => [kind, pick(choices)]));
      if (compose(examined, "one", { answers, without: [] })) saved += 1;
    } catch (error) {
      if ((error as Error).name !== "SignedInError") throw new Error(`Recording made from ${from}`, { cause: error });
    }
  }
  assert.ok(saved > 1000, `${saved} were saved`);
});
