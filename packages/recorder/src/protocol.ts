/**
 * What the extension sends and this program answers. The extension lives in another repository under another licence,
 * so the two share this description, docs/recorder-protocol.md, and no code.
 */
export const protocol = 1;
export const hostName = "org.openuji.journey_recorder";
/** Fixed by the key in the extension's manifest, so it is the same on every computer. */
export const extensionId = "lfmecjbagchoambkikkcekijlmcambgg";

/** Names the place of a fault and never the value found there. */
export class ProtocolError extends Error {
  override name = "ProtocolError";
}

type Headers = Readonly<Record<string, string>>;
const missing = ["too-large", "unfinished", "failed", "unavailable"] as const;
export type Missing = (typeof missing)[number];
export type Resource = Readonly<{
  type: "resource"; id: number; startedAtMs: number; kind: string; size: number;
  request: Readonly<{ method: string; url: string; headers: Headers; body: string | null }>;
  response: Readonly<{ status: number; mimeType: string; headers: Headers }> | null;
  /** False if the headers are only those a page may see, so without the cookies. */
  rawHeaders: boolean;
  encoding: "base64" | "utf8" | null;
  missing?: Missing;
}>;
export type Environment = Readonly<{ userAgent: string; language: string; timezone: string; viewport: Readonly<{ width: number; height: number }>; scaleFactor: number }>;

type Named = Readonly<{ role: string; name: string }>;
export type SeenElement = Named & Readonly<{ states: Readonly<Record<string, string | number | boolean>>; within: readonly Named[]; position: Readonly<{ index: number; of: number }> | null }>;
export type SeenStep = Readonly<{
  atMs: number; url: string; before: SeenElement | null;
  action: Readonly<{ kind: "key"; key: string; modifiers: readonly string[] }> | Readonly<{ kind: "click"; target: SeenElement | null }>;
  after: Readonly<{ kind: "focus"; element: SeenElement | null; sameElement: boolean; url: string; dialogs: readonly Named[] }> | Readonly<{ kind: "document-left" }>;
}>;

export const questionKinds = ["entered", "email", "phone", "bank", "ip", "media", "name", "consent"] as const;
export type QuestionKind = (typeof questionKinds)[number];
const choices = ["keep", "replace", "leave-out"] as const;
export type Choice = (typeof choices)[number];
export type Decision = Readonly<{ name: string; answers: Readonly<Partial<Record<QuestionKind, Choice>>>; without: readonly string[] }>;

export type Incoming =
  | Readonly<{ type: "hello"; protocol: number }>
  | Readonly<{ type: "begin"; page: string; environment: Environment }>
  | Resource
  | Readonly<{ type: "chunk"; id: number; seq: number; data: string; last: boolean }>
  | Readonly<{ type: "step"; step: SeenStep }>
  | Readonly<{ type: "finish"; storage: readonly string[] }>
  | (Readonly<{ type: "save" }> & Decision);

export type Question = Readonly<{ kind: QuestionKind; examples: readonly string[]; count: number; files: readonly string[]; onPage: boolean; choices: readonly Choice[] }>;
export type Problem = "name-invalid" | "name-taken" | "page-left-out";
export type Review = Readonly<{
  name: string;
  hosts: readonly Readonly<{ host: string; files: number; bytes: number }>[];
  questions: readonly Question[];
  replaced: number;
  problem?: Problem;
}>;
export type Saved = Readonly<{ name: string; files: number; bytes: number; leftOut: number; steps: number; commands: readonly string[] }>;

/** What the program does between `finish` and `review`: it searches the contents, then the addresses and requests, and puts the questions together. */
export type Stage = "contents" | "addresses" | "questions";
/** Tells how far a stage is. */
export type Tell = (stage: Stage, done: number, of: number) => void;

/** The reason that says somebody is signed in. */
export const signedIn = "signed-in";
export type Answer =
  | Readonly<{ type: "ready"; protocol: number }>
  | Readonly<{ type: "ack"; id: number; seq: number }>
  | Readonly<{ type: "progress"; stage: Stage; done: number; of: number }>
  | Readonly<{ type: "review"; review: Review }>
  | Readonly<{ type: "saved"; saved: Saved }>
  | Readonly<{ type: "failed"; reason: string }>;

type Json = Readonly<Record<string, unknown>>;
type Test = (value: unknown) => boolean;
const text: Test = (v) => typeof v === "string";
const flag: Test = (v) => typeof v === "boolean";
const count: Test = (v) => Number.isSafeInteger(v) && (v as number) >= 0;
const amount: Test = (v) => typeof v === "number" && Number.isFinite(v);
const object: Test = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const orNull = (test: Test): Test => (v) => v === null || test(v);
const listOf = (test: Test): Test => (v) => Array.isArray(v) && v.every(test);
const oneOf = (values: readonly unknown[]): Test => (v) => values.includes(v);
const mapOf = (test: Test): Test => (v) => object(v) && Object.values(v as Json).every(test);
/** Exactly these fields: what nobody expects is not taken in. */
const shape = (fields: Readonly<Record<string, Test>>): Test => (v) =>
  object(v) && Object.entries(fields).every(([k, test]) => test((v as Json)[k])) && Object.keys(v as Json).every((k) => Object.hasOwn(fields, k));
const either = (...tests: readonly Test[]): Test => (v) => tests.some((test) => test(v));

const named = shape({ role: text, name: text });
const element = orNull(shape({
  role: text, name: text, states: mapOf(either(text, amount, flag)), within: listOf(named), position: orNull(shape({ index: count, of: count })),
}));
const step = shape({
  atMs: amount, url: text, before: element,
  action: either(shape({ kind: oneOf(["key"]), key: (v) => text(v) && (v as string).length <= 12, modifiers: listOf(oneOf(["Shift", "Control", "Alt", "Meta"])) }), shape({ kind: oneOf(["click"]), target: element })),
  after: either(shape({ kind: oneOf(["focus"]), element, sameElement: flag, url: text, dialogs: listOf(named) }), shape({ kind: oneOf(["document-left"]) })),
});

const messages: Readonly<Record<Incoming["type"], Readonly<Record<string, Test>>>> = {
  hello: { protocol: count },
  begin: {
    page: (v) => text(v) && URL.canParse(v as string) && /^https?:/.test(v as string),
    environment: shape({ userAgent: text, language: text, timezone: text, viewport: shape({ width: count, height: count }), scaleFactor: amount }),
  },
  resource: {
    id: count, startedAtMs: amount, kind: text, size: count, rawHeaders: flag,
    request: shape({ method: text, url: (v) => text(v) && URL.canParse(v as string), headers: mapOf(text), body: orNull(text) }),
    response: orNull(shape({ status: count, mimeType: text, headers: mapOf(text) })),
    encoding: oneOf([null, "base64", "utf8"]),
    missing: oneOf([undefined, ...missing]),
  },
  chunk: { id: count, seq: count, data: text, last: flag },
  step: { step },
  finish: { storage: listOf(text) },
  save: { name: text, answers: (v) => mapOf(oneOf(choices))(v) && Object.keys(v as Json).every(oneOf(questionKinds)), without: listOf(text) },
};

export function checked(message: unknown): Incoming {
  const type = object(message) ? (message as Json)["type"] : undefined;
  if (typeof type !== "string" || !Object.hasOwn(messages, type)) throw new ProtocolError("A message has no known type");
  for (const [field, test] of Object.entries(messages[type as Incoming["type"]])) if (!test((message as Json)[field])) throw new ProtocolError(`Unexpected ${type}.${field}`);
  return message as Incoming;
}
