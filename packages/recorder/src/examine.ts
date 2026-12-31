import { type HarEntry, isIdentifier, looksRandom, sessionSecrets } from "@ba-lab/capture";
import { consentCookieNames, consentIn } from "./consent.ts";
import type { Recording } from "./intake.ts";
import { callbackIn, decoded, documentUrl, holds, itemsOf, mayHold, pageOf, type Item } from "./items.ts";
import { handedTokens, personalValues } from "./personal.ts";
import { ProtocolError, type Question, type QuestionKind, type SeenElement, type SeenStep, type Tell } from "./protocol.ts";
import { bytesOf, finder, Pieces, placeholder, textOf, type Finder } from "./values.ts";

/** What was found in a recording. It holds real values, so it stays in memory. */
export type Examined = Readonly<{
  recording: Recording;
  items: readonly Item[];
  /** The page and the redirects that led to it. */
  page: readonly Item[];
  /** Replaced without a question: what belongs to this session of the browser. */
  secrets: readonly Finder[];
  /** How many of them were in a content. */
  found: number;
  /** What was allowed in a cookie dialog, and whether a file for everybody has it too. */
  consents: ReadonlyMap<string, boolean>;
  /** To be decided by the person. */
  values: Readonly<Partial<Record<QuestionKind, readonly Finder[]>>>;
  media: ReadonlySet<Item>;
  /** Names of elements that no content explains. */
  names: ReadonlySet<string>;
  /** Values in addresses that say nothing about the person: they came from the site, or are too short to. */
  writable: ReadonlySet<string>;
}>;

/** The recording is of somebody who is known to the site. */
export class SignedInError extends Error {
  override name = "SignedInError";
}

/** Only a page that somebody reached by signing in is asked for like this. */
function returnsFromSignIn({ url, requestBody }: HarEntry): boolean {
  const [query, hash, form] = [url.search, url.hash.slice(1), requestBody ?? ""].map((t) => new URLSearchParams(t)) as [URLSearchParams, URLSearchParams, URLSearchParams];
  return hash.has("access_token") || [query, hash, form].some((p) => p.has("id_token") || p.has("SAMLResponse") || (p.has("code") && p.has("state")));
}
function requireSignedOut(items: readonly Item[], [first]: readonly Item[]): void {
  if (!first) throw new ProtocolError("The recording does not begin with its page");
  // Without its raw headers, nobody can tell whether the request had cookies.
  if (!first.rawHeaders || ["cookie", "authorization"].some((name) => first.entry.requestHeaders.has(name))) throw new SignedInError("The page was not asked for by a new visitor");
  if (items.some((i) => i.kind === "Document" && returnsFromSignIn(i.entry))) throw new SignedInError("The page was reached by signing in");
}

/** Whether a value of an address may be written: itself, or as an address with nothing else in it. */
export function isWritable(value: string, writable: ReadonlySet<string>): boolean {
  const inner = addressIn(value);
  return writable.has(value) || (inner !== null && [inner.origin + inner.pathname, ...valuesIn(inner)].every((v) => writable.has(v)));
}

const isObject = (v: unknown): v is object => typeof v === "object" && v !== null;
const leaves = (value: unknown): readonly string[] => (isObject(value) ? Object.values(value).flatMap(leaves) : typeof value === "string" || typeof value === "number" ? [String(value)] : []);
const parsed = (text: string): unknown => {
  try { return JSON.parse(text); } catch { return undefined; }
};
/** The single values in something that may be JSON. */
const partsOf = (text: string): readonly string[] => {
  const json = parsed(text);
  return isObject(json) ? leaves(json) : [text];
};

const addressIn = (value: string): URL | null => (/^https?:/.test(value) ? URL.parse(value) : null);
/** The values an address carries. One of them may be an address again. */
export function valuesIn(url: URL): readonly string[] {
  const nested = (v: string) => { const inner = addressIn(v); return inner ? [inner.origin + inner.pathname, ...valuesIn(inner)] : partsOf(v); };
  const hash = decoded(url.hash.slice(1));
  return [...url.pathname.split("/").map(decoded).filter(isIdentifier), ...[...url.searchParams.values()].flatMap(nested), ...(hash ? [hash] : [])];
}
function valuesInBody(body: string | null): readonly string[] {
  if (!body) return [];
  if (isObject(parsed(body))) return partsOf(body);
  const parts = [...body.matchAll(/\r\n\r\n([^\r\n]+)\r\n--/g)].map((m) => m[1]!);
  return parts.length ? parts : [...new URLSearchParams(body).values()].flatMap(partsOf);
}

/** Every name in a step, with those around an element. */
export const elementsOf = ({ before, action, after }: SeenStep): readonly SeenElement[] =>
  [before, action.kind === "click" ? action.target : null, after.kind === "focus" ? after.element : null].filter((e) => e !== null);
const namesOf = (step: SeenStep): readonly string[] =>
  [...elementsOf(step).flatMap(({ name, within }) => [name, ...within.map((w) => w.name)]), ...(step.after.kind === "focus" ? step.after.dialogs.map((d) => d.name) : [])].filter(Boolean);

/** Typing, and pasting with the keyboard. Text that comes without a key is recorded as typing. */
const entersText = ({ action }: SeenStep): boolean => action.kind === "key" && (action.key === "Text" || (action.key === "v" && action.modifiers.some((m) => m === "Control" || m === "Meta")));

/** Something a person could be recognised by. */
const says = (value: string): boolean => /\p{L}{3}|\d{5}/u.test(value) && value.length <= 4000 && placeholder(value) !== value;

export function examine(recording: Recording, tell: Tell = () => undefined): Examined {
  tell("contents", 0, recording.resources.length);
  const items = itemsOf(recording);
  const page = pageOf(items);
  requireSignedOut(items, page);
  const { environment, steps } = recording;
  const stepNames = bytesOf(steps.flatMap(namesOf).join("\n"));
  const contents = new Pieces();
  for (const { bytes, location } of items) for (const b of [bytes ?? "", location]) contents.add(b);
  const answers = new Pieces();
  answers.add(stepNames);
  for (const { bytes, location, shared } of items) if (!shared) for (const b of [bytes ?? "", location]) answers.add(b);

  /** A file for everybody has it, so it says nothing about anybody. */
  const known = new Map<string, boolean>();
  const isPublic = (value: Finder): boolean => {
    const before = known.get(value.value);
    if (before !== undefined) return before;
    const result = items.some((i) => i.shared && ((i.bytes !== null && !mayHold(i, value) && value.in(i.bytes, i.charset)) || (/Script|Stylesheet|Font/.test(i.kind) && value.in(bytesOf(decoded(i.entry.url.pathname))))));
    known.set(value.value, result);
    return result;
  };

  const inHost = (value: string): boolean => items.some((i) => i.entry.url.host.includes(value));

  const secrets = new Map<string, Finder>();
  const consents = new Map<string, boolean>();
  const isFound = (value: string): boolean => secrets.has(value) || consents.has(value);
  const addSecret = (value: string, isCredential = false): void => {
    if (value.length < 6 || isFound(value) || placeholder(value) === value) return;
    const found = finder(value);
    if (consentIn(value) !== null) {
      consents.set(value, isPublic(found));
      return;
    }
    // A page may keep the name of a host. A cookie in the name of a host stays a cookie.
    if (!isPublic(found) && (isCredential || !inHost(value))) secrets.set(value, found);
  };
  for (const value of sessionSecrets(items.map((i) => i.entry)).keys()) addSecret(value, true);
  for (const text of recording.storage.flatMap(partsOf)) {
    const inner = addressIn(text);
    // A page also keeps addresses and whole texts. Only what they hand over can belong to the session.
    for (const value of inner ? inner.searchParams.values() : /\s/.test(text) ? handedTokens(text) : [text]) if (value.length >= 8 && looksRandom(value)) addSecret(value);
  }

  const values: Partial<Record<QuestionKind, Map<string, Finder>>> = {};
  const ask = (kind: QuestionKind, value: string, publicToo = false): void => {
    const of = (values[kind] ??= new Map());
    // What looks like its own placeholder says nothing.
    if (isFound(value) || of.has(value) || placeholder(value) === value.toLowerCase()) return;
    if (publicToo || !(inHost(value) || isPublic(finder(value)))) of.set(value, finder(value, { anyCase: !looksRandom(value) }));
  };
  for (const [at, item] of items.entries()) {
    tell("contents", at + 1, items.length);
    if (item.shared || !item.isText || item.bytes === null) continue;
    const text = textOf(item.bytes, item.charset);
    for (const value of handedTokens(text)) addSecret(value);
    for (const [kind, find] of Object.entries(personalValues)) for (const value of new Set(find(text))) ask(kind as QuestionKind, value);
  }

  // What addresses and requests say: it came from the site before, or the person entered it, or the browser made it up.
  const writable = new Set<string>();
  const own = new Set([environment.userAgent, environment.language, environment.timezone]);
  // A page names the function itself, and without that name its answer calls nothing.
  const callbacks = new Set(items.map((i) => callbackIn(i.entry)).filter((name) => name !== undefined && /^[A-Za-z_$][\w$.]*$/.test(name)));
  const isPlain = (value: string) => value.length < 3 || callbacks.has(value) || /^(-?\d{1,4}(\.\d{1,4})?|true|false|null|undefined)$/.test(value) || own.has(value);
  const contentHas = (value: Finder, before = Infinity) => contents.mayHave(value.value) && items.some((i) => i.startedAtMs < before && ((i.bytes !== null && value.in(i.bytes, i.charset)) || value.in(i.location)));
  const typedAt = Math.min(Infinity, ...steps.filter(entersText).map((s) => s.atMs));
  const address = new URL(recording.page);
  const met = new Set(valuesIn(address));
  for (const value of met) {
    // A fragment is never sent, so a page that has it did not learn it from the person.
    const isPlace = value === decoded(address.hash.slice(1)) && contentHas(finder(value));
    if (!isPlace && !isPlain(value) && says(value) && !inHost(value) && !isPublic(finder(value))) ask("entered", value);
    else writable.add(value);
  }
  const segments = (url: URL): readonly string[] => url.pathname.split("/").map(decoded).filter((s) => !isPlain(s) && says(s));
  const metPaths = new Set(segments(address));
  /** Whether the site had this piece of an address before. Whole paths are links and settings, single steps of one are only taken from code. */
  const offersPath = (path: string, before: number, codeOnly: boolean) => {
    const literal = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("/", "\\\\?/");
    const pattern = new RegExp(`${literal}(?![A-Za-z0-9\\x80-\\xff%])`);
    return items.some((i) => i.startedAtMs < before && i.bytes !== null && (!codeOnly || i.kind === "Script") && pattern.test(i.bytes));
  };
  const meet = (url: URL, atMs: number, body: string | null = null, at = -1): void => {
    const typed = atMs >= typedAt;
    // After somebody typed, the text may be in a path that the site itself did not offer. A path is written as it is.
    if (typed && !offersPath(url.pathname, atMs, false)) for (const s of segments(url)) if (!metPaths.has(s) && !offersPath(`/${encodeURIComponent(s)}`, atMs, true)) ask("entered", s, true);
    if (!typed) for (const s of segments(url)) metPaths.add(s);
    for (const value of new Set([...url.searchParams.values(), ...valuesIn(url), ...valuesInBody(body)])) {
      if (met.has(value)) continue;
      met.add(value);
      const exact = finder(value);
      const offered = isPlain(value) || contentHas(exact, atMs);
      // Nobody can tell a typed value from another one. One that is left open also fits what a replay types.
      if (!typed && offered) writable.add(value);
      if (at < 0 || isPlain(value) || !says(value) || isFound(value)) continue;
      // A file for everybody counts only if the request had the value too, which is rare enough to be looked at each time.
      const returns = (v: Finder) => (answers.mayHave(value) ? v.in(stepNames) || items.slice(at).some((i) => holds(i, v)) : items.slice(at).some((i) => i.shared && holds(i, v)));
      if (looksRandom(value)) {
        if (!offered && returns(exact)) addSecret(value);
      } else if ((typed || !offered) && returns(finder(value, { anyCase: true }))) ask("entered", value, typed);
    }
  };
  for (const [at, { entry: { url, requestBody }, startedAtMs }] of items.entries()) {
    tell("addresses", at + 1, items.length);
    meet(url, startedAtMs, requestBody, at);
  }
  for (const s of steps) {
    meet(documentUrl(s.url), s.atMs);
    if (s.after.kind === "focus") meet(documentUrl(s.after.url), s.atMs);
  }

  tell("questions", 0, 1);
  return {
    recording, items, page, writable, consents, secrets: [...secrets.values()], found: [...secrets.values()].filter((s) => items.some((i) => holds(i, s))).length,
    values: Object.fromEntries(Object.entries(values).filter(([, of]) => of.size).map(([kind, of]) => [kind, [...of.values()]])),
    media: new Set(items.filter((i) => i.isMedia && !i.lost)),
    names: unexplained(new Set(steps.flatMap(namesOf)), items, contents),
  };
}

/** Names with a word that is in no content. The page made it up, perhaps from what somebody typed. */
function unexplained(names: ReadonlySet<string>, items: readonly Item[], contents: Pieces): ReadonlySet<string> {
  const known = new Map<string, boolean>();
  const isKnown = (word: string): boolean => {
    let result = known.get(word);
    if (result === undefined) {
      const lower = word.toLowerCase();
      // A style may show a text in capitals.
      const spellings = [...new Set([word, lower, word.toUpperCase(), lower.charAt(0).toUpperCase() + lower.slice(1)])].map((w) => finder(w));
      result = contents.mayHave(word) && items.some((i) => i.isText && i.bytes !== null && spellings.some((s) => s.in(i.bytes!, i.charset)));
      known.set(word, result);
    }
    return result;
  };
  return new Set([...names].filter((name) => name.split(/[^\p{L}\p{N}]+/u).filter((w) => /\p{L}{2}|\d{4}/u.test(w)).some((w) => !isKnown(w))));
}

const short = (text: string, length = 120): string => (text.length > length ? `${text.slice(0, length - 1)}…` : text);
const some = (texts: Iterable<string>, count: number): readonly string[] => [...new Set([...texts].map((t) => short(t)))].slice(0, count);
const fileOf = ({ entry: { url } }: Item): string => url.host + url.pathname;

/** What a person has to look at. Chrome takes no answer above 1 MB, so it holds examples only. */
export function questionsOf({ items, page, values, media, names, consents }: Examined): readonly Question[] {
  const questions: Question[] = (Object.entries(values) as [QuestionKind, readonly Finder[]][]).map(([kind, found]) => {
    const files = items.filter((i) => found.some((f) => holds(i, f)));
    return {
      kind, examples: some(found.map((f) => f.value), 50), count: found.length, files: some(files.map(fileOf), 10),
      onPage: files.some((f) => page.includes(f)), choices: ["keep", "replace", "leave-out"],
    };
  });
  if (media.size) questions.push({ kind: "media", examples: some([...media].map(fileOf), 50), count: media.size, files: [], onPage: page.some((p) => media.has(p)), choices: ["keep", "leave-out"] });
  if (names.size) questions.push({ kind: "name", examples: some(names, 50), count: names.size, files: [], onPage: false, choices: ["keep", "leave-out"] });
  if (consents.size) {
    const cookies = consentCookieNames(items.map((i) => i.entry));
    const examples = some(cookies.length ? cookies : [...consents.keys()].map((c) => short(c, 40)), 50);
    questions.push({ kind: "consent", examples, count: examples.length, files: [], onPage: false, choices: ["keep", "replace"] });
  }
  return questions;
}

export function hostsOf(items: readonly Item[]): readonly Readonly<{ host: string; files: number; bytes: number }>[] {
  const hosts = new Map<string, { host: string; files: number; bytes: number }>();
  for (const { entry: { url, body }, lost } of items) {
    if (lost) continue;
    const of = hosts.get(url.host) ?? { host: url.host, files: 0, bytes: 0 };
    hosts.set(url.host, { ...of, files: of.files + 1, bytes: of.bytes + (body?.length ?? 0) });
  }
  return [...hosts.values()];
}
