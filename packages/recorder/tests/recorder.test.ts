import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { decodeMessage, encodeMessage, extensionId, hostName, readMessages, receive, register, toHarEntries, type Recording } from "../src/index.ts";

const hello = { type: "hello", protocol: 1 };
const begin = { type: "begin", page: "https://sample.invalid/", environment: { userAgent: "Test", language: "en", timezone: "UTC", viewport: { width: 800, height: 600 }, scaleFactor: 2 } };
const resource = (id: number, more: object = {}) => ({
  type: "resource", id, startedAtMs: 1_800_000_000_000, kind: "Fetch", size: 6, rawHeaders: true, encoding: "utf8",
  request: { method: "GET", url: "https://sample.invalid/data?q=1", headers: { cookie: "sid=fictional" }, body: null },
  response: { status: 200, mimeType: "text/plain", headers: { "content-type": "text/plain; charset=utf-8" } }, ...more,
});
const chunk = (id: number, seq: number, data: string, last: boolean) => ({ type: "chunk", id, seq, data, last });

const review = { name: "sample", hosts: [], questions: [], replaced: 0 };
const save = { type: "save", name: "sample", answers: {}, without: [] };
const saved = { name: "sample", files: 1, bytes: 1, leftOut: 0, steps: 0, commands: [] };
const step = { atMs: 1, url: "https://sample.invalid/", before: null, action: { kind: "key", key: "Tab", modifiers: [] }, after: { kind: "document-left" } };

/** Plays the extension's side. Gives the answers and the recording, if one was taken over. */
async function play(messages: readonly unknown[], limits?: { fileBytes: number; totalBytes: number }) {
  const input = new PassThrough();
  const output = new PassThrough();
  for (const m of messages) input.write(encodeMessage(m));
  input.end();
  let taken: Recording | null = null;
  const complete = await receive(input, output, (r, tell) => {
    taken = r;
    for (let done = 0; done <= 1000; done += 1) tell("contents", done, 1000);
    return { review, save: ({ name }) => (name === "taken" ? { review: { ...review, problem: "name-taken" } } : { saved }) };
  }, limits);
  output.end();
  const answers: any[] = [];
  for await (const a of readMessages(output)) answers.push(a);
  return { complete, answers, taken: taken as Recording | null };
}

test("messages arrive whole however the connection cuts them", async () => {
  const bytes = Buffer.concat([{ a: "Grüße" }, [], { b: "x".repeat(5000) }].map(encodeMessage));
  for (const size of [1, 3, 7, 4096, bytes.length]) {
    const input = new PassThrough();
    for (let i = 0; i < bytes.length; i += size) input.write(bytes.subarray(i, i + size));
    input.end();
    const read: unknown[] = [];
    for await (const m of readMessages(input)) read.push(m);
    assert.deepEqual(read, [{ a: "Grüße" }, [], { b: "x".repeat(5000) }]);
  }
});

test("an end inside a message, an impossible length and broken JSON are errors that quote nothing", async () => {
  const read = async (bytes: Buffer) => { const input = new PassThrough(); input.end(bytes); for await (const _ of readMessages(input)); };
  await assert.rejects(read(encodeMessage({ secret: "4711" }).subarray(0, -1)), /ended inside a message/);
  await assert.rejects(read(Buffer.from([255, 255, 255, 255])), /larger than Chrome allows/);
  assert.throws(() => decodeMessage(Buffer.from('{"secret": 4711')), (e: Error) => !e.message.includes("4711"));
});

test("a complete recording is taken over, with every chunk acknowledged", async () => {
  const { complete, answers, taken } = await play([
    hello, begin, resource(1), chunk(1, 0, "Grü", false), chunk(1, 1, "ße", true),
    resource(2, { encoding: "base64" }), chunk(2, 0, Buffer.from([0, 255, 10]).toString("base64"), true),
    { type: "step", step: { ...step, atMs: 2 } }, { type: "step", step }, resource(3, { encoding: null, missing: "too-large" }), { type: "finish", storage: ["kept"] }, { ...save, name: "taken" }, save,
  ]);
  assert.equal(complete, true);
  assert.deepEqual(answers, [
    { type: "ready", protocol: 1 }, { type: "ack", id: 1, seq: 0 }, { type: "ack", id: 1, seq: 1 }, { type: "ack", id: 2, seq: 0 },
    { type: "progress", stage: "contents", done: 0, of: 1000 }, { type: "progress", stage: "contents", done: 1000, of: 1000 },
    { type: "review", review }, { type: "review", review: { ...review, problem: "name-taken" } }, { type: "saved", saved },
  ]);
  assert.deepEqual([taken!.storage, taken!.steps], [["kept"], [step, { ...step, atMs: 2 }]]);
  assert.deepEqual(taken!.resources.map((r) => r.body), [Buffer.from("Grüße"), Buffer.from([0, 255, 10]), null]);
  const [entry] = toHarEntries(taken!);
  assert.deepEqual([entry!.url.href, entry!.mimeType, entry!.requestHeaders.get("cookie"), entry!.body?.toString()], ["https://sample.invalid/data?q=1", "text/plain", "sid=fictional", "Grüße"]);
});

test("without its end, nothing of a recording is taken over", async () => {
  const { complete, answers, taken } = await play([hello, begin, resource(1), chunk(1, 0, "Grüße", true)]);
  assert.deepEqual([complete, taken, answers.at(-1)], [false, null, { type: "ack", id: 1, seq: 0 }]);
});

test("anything off the protocol ends the recording and names the place, not the value", async () => {
  const cases: readonly (readonly [RegExp, readonly unknown[]])[] = [
    [/first message must be hello/, [begin]],
    [/speaks version 2, this program version 1/, [{ type: "hello", protocol: 2 }]],
    [/no known type/, [hello, { type: "constructor" }]],
    [/step before begin/, [hello, { type: "step", step }]],
    [/Unexpected step.step/, [hello, begin, { type: "step", step: { ...step, typed: "4711" } }]],
    [/save before finish/, [hello, begin, save]],
    [/Unexpected save.answers/, [hello, begin, { ...save, answers: { email: "4711" } }]],
    [/Unexpected resource.request/, [hello, begin, resource(1, { request: { method: "GET", url: "4711", headers: {}, body: null } })]],
    [/Unexpected resource.rawHeaders/, [hello, begin, resource(1, { rawHeaders: "4711" })]],
    [/chunk out of order/, [hello, begin, resource(1), chunk(1, 1, "4711", true)]],
    [/resource inside another/, [hello, begin, resource(1), resource(2)]],
    [/finish inside a resource/, [hello, begin, resource(1), { type: "finish", storage: [] }]],
  ];
  for (const [expected, messages] of cases) {
    const { complete, answers, taken } = await play(messages);
    assert.deepEqual([complete, taken], [false, null]);
    assert.equal(answers.at(-1).type, "failed");
    assert.match(answers.at(-1).reason, expected);
    assert.doesNotMatch(answers.at(-1).reason, /4711/);
  }
});

test("a file or a recording above the limit is refused", async () => {
  const limits = { fileBytes: 4, totalBytes: 6 };
  const four = (id: number) => [resource(id), chunk(id, 0, "1234", true)];
  assert.match((await play([hello, begin, resource(1), chunk(1, 0, "12345", true)], limits)).answers.at(-1).reason, /file is larger/);
  assert.match((await play([hello, begin, ...four(1), ...four(2)], limits)).answers.at(-1).reason, /recording is larger/);
});

test("a browser is told where the program is, for this extension only", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "ba-lab-register-"));
  try {
    const manifest = JSON.parse(readFileSync(register(folder, path.join(folder, "bin"), "/some where/it's.ts", { NAME: "a b" }), "utf8"));
    assert.deepEqual([manifest.name, manifest.type, manifest.allowed_origins], [hostName, "stdio", [`chrome-extension://${extensionId}/`]]);
    assert.equal(readFileSync(manifest.path, "utf8"), `#!/bin/sh\nexec env NAME='a b' '${process.execPath}' '/some where/it'\\''s.ts' "$@"\n`);
    assert.equal(statSync(manifest.path).mode & 0o111, 0o111);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
