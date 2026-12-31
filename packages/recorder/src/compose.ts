import { type HarEntry, type Manifest, maskPath, type Query, sanitize } from "@ba-lab/capture";
import { consentCookies, consentIn } from "./consent.ts";
import { type Examined, isWritable } from "./examine.ts";
import { decoded, documentUrl, holds, type Item } from "./items.ts";
import type { Decision, Environment, QuestionKind, SeenElement, SeenStep } from "./protocol.ts";
import { bytesOf, finder, type Finder, textOf } from "./values.ts";

/** An address without what may not be written. `null` stands for a value that was there. */
export type Address = Readonly<{ url: string; query: Query; hash: string | null }>;
/** The name is null if it may not be written. */
export type Named = Readonly<{ role: string; name: string | null }>;
export type StoredElement = Omit<SeenElement, "name" | "within"> & Named & Readonly<{ within: readonly Named[] }>;
export type StoredStep = Readonly<{
  /** Since the page was asked for. */
  atMs: number;
  address: Address;
  before: StoredElement | null;
  action: Exclude<SeenStep["action"], { kind: "click" }> | Readonly<{ kind: "click"; target: StoredElement | null }>;
  after: Readonly<{ kind: "focus"; element: StoredElement | null; sameElement: boolean; address: Address; dialogs: readonly Named[] }> | Readonly<{ kind: "document-left" }>;
}>;
export type Reason = NonNullable<Item["lost"]> | "host" | "session-value" | QuestionKind;
/** What a saved recording says besides its files. */
export type RecordingFile = Readonly<{
  schema: "ba-lab/recording@1";
  start: Address;
  environment: Environment;
  steps: readonly StoredStep[];
  leftOut: readonly Readonly<{ method: string; url: string; reason: Reason }>[];
  /** Files in which something was replaced. */
  altered: readonly string[];
}>;
export type Composed = Readonly<{ manifest: Manifest; files: ReadonlyMap<string, Buffer>; file: RecordingFile }>;

/** Stands for a path of which nothing may be written. It has no letter that could be part of a value. */
const nothing = "/*";

/** What the address of a file and its redirect say. The names of hosts are public. */
function addressTexts(url: URL, query: Query, location?: string): readonly string[] {
  const target = location === undefined ? null : URL.parse(location, url);
  const [from, to] = [url.pathname, target ? target.pathname + target.search + target.hash : location ?? ""];
  // A value can itself be written like a piece of an address, and files are named after addresses in small letters.
  return [from, from.toLowerCase(), maskPath(from), decoded(from), to, decoded(to), ...query.flat().filter((t) => t !== null), ...(target ? [...target.searchParams].flat() : [])];
}

/** Makes what is written out of a recording and a decision. Null if the page itself would be missing. */
export function compose({ recording, items, page, secrets: session, consents, values, media, names, writable }: Examined, id: string, { answers, without }: Omit<Decision, "name">): Composed | null {
  const keepsConsent = answers.consent === "keep";
  // A consent belongs to the session, unless the person says otherwise. Even then the time of the day does.
  const secrets = [...session, ...[...consents].flatMap(([value, isPublic]) => {
    const kept = keepsConsent ? consentIn(value)! : undefined;
    return isPublic || kept === value ? [] : [finder(value, kept === undefined ? {} : { to: kept })];
  })];
  const asked = Object.entries(values) as [QuestionKind, readonly Finder[]][];
  // A value may be of two kinds, such as a mail address that was entered. The stricter answer counts.
  const dropped = asked.flatMap(([kind, found]) => (answers[kind] === "keep" || answers[kind] === "replace" ? [] : found.map((value) => ({ kind, value }))));
  const masked = [...secrets, ...asked.flatMap(([kind, found]) => (answers[kind] === "replace" ? found : []))];
  const kept = new Set([...writable, ...asked.flatMap(([kind, found]) => (answers[kind] === "keep" ? found.map((f) => f.value) : []))]);
  /** Everything that may not be written as it is, and what to say of a file that cannot do without it. */
  const refused: readonly Readonly<{ kind: Reason; value: Finder }>[] = [
    ...dropped, ...secrets.map((value) => ({ kind: "session-value" as const, value })), ...asked.flatMap(([kind, found]) => (answers[kind] === "replace" ? found.map((value) => ({ kind, value })) : [])),
  ];
  const isRefused = (text: string): boolean => refused.some(({ value }) => value.in(bytesOf(text)));
  const mask = (text: string): string => textOf(masked.reduce((b, f) => f.replace(b), bytesOf(text)));

  const maskUrl = (url: URL): URL => {
    const result = new URL(url);
    // The name of a host is public, unless it was made up for this session.
    const host = secrets.reduce((h, f) => f.replace(h), url.host);
    if (host !== url.host) result.host = host;
    const steps = url.pathname.split("/").map((s) => { const plain = decoded(s); const safe = mask(plain); return safe === plain ? s : encodeURIComponent(safe); }).join("/");
    // A value may go over several steps of the path.
    const whole = mask(decoded(steps));
    const path = whole === decoded(steps) ? steps : whole.split("/").map(encodeURIComponent).join("/");
    if (path !== url.pathname) result.pathname = path;
    const query = [...url.searchParams].map(([k, v]) => [mask(k), mask(v)] as [string, string]);
    if (query.some(([k, v], i) => { const [key, value] = [...url.searchParams][i]!; return k !== key || v !== value; })) result.search = String(new URLSearchParams(query));
    const hash = decoded(url.hash);
    if (mask(hash) !== hash) result.hash = mask(hash);
    return result;
  };
  const queryOf = (url: URL): Query => [...url.searchParams].map(([k, v]) => [mask(k), isWritable(v, kept) && !isRefused(v) ? v : null]);
  /** A path that still says too much is not written at all. */
  const writablePath = (pathname: string): string => (isRefused(pathname) || isRefused(decoded(pathname)) ? nothing : pathname);
  const addressOf = (url: URL): Address => {
    const hash = decoded(url.hash.slice(1));
    const safe = maskUrl(url);
    const { origin, protocol } = safe;
    // What follows after `data:` is a content.
    if (origin === "null") return { url: protocol, query: [], hash: "" };
    return { url: origin + writablePath(safe.pathname), query: queryOf(url).map(([k, v]) => [isRefused(k) ? "*" : k, v]), hash: hash === "" ? "" : kept.has(hash) && !isRefused(hash) ? hash : null };
  };
  /** What is left out leaves its address in the list, without anything in it that identifies. */
  const listed = (url: URL): string => {
    const { origin, pathname } = maskUrl(url);
    return origin + writablePath(maskPath(pathname.split("/").map((s) => (isRefused(decoded(s)) ? "*" : s)).join("/")));
  };

  const refusal = (item: Item): Reason | null => {
    if (item.lost) return item.lost;
    if (without.includes(item.entry.url.host)) return "host";
    if (media.has(item) && answers.media !== "keep") return "media";
    const path = bytesOf(decoded(item.entry.url.pathname));
    const found = dropped.find(({ value }) => holds(item, value) || value.in(path) || value.in(item.location));
    if (found) return found.kind;
    // Nothing can be replaced inside a picture or a program.
    return !item.isText && masked.some((f) => holds(item, f)) ? "session-value" : null;
  };
  const refusals = new Map(items.map((i) => [i, refusal(i)]));

  const queries = new Map<URL, Query>();
  const cookies = new Map<URL, string>();
  const altered = new Set<URL>();
  const entries = items.filter((i) => refusals.get(i) === null).flatMap((item): HarEntry[] => {
    const { entry } = item;
    const url = maskUrl(entry.url);
    const query = queryOf(entry.url);
    const headers = new Map([...entry.responseHeaders].map(([name, value]) => [name, secrets.reduce((b, f) => f.replace(b), value)]));
    const target = entry.responseHeaders.get("location");
    const from = target === undefined ? null : URL.parse(target, entry.url);
    if (from) {
      const to = maskUrl(from);
      if (to.href !== from.href) headers.set("location", to.href);
    }
    // Not everything can be replaced in an address. Then the file has to stay out, and not the whole recording.
    const left = refused.find(({ value }) => addressTexts(url, query, headers.get("location")).some((text) => value.in(bytesOf(text))));
    if (left) {
      refusals.set(item, left.kind);
      return [];
    }
    queries.set(url, query);
    if (keepsConsent) cookies.set(url, consentCookies(entry.responseHeaders.get("set-cookie") ?? "").filter((c) => !isRefused(c)).join("\n"));
    const here = masked.filter((f) => holds(item, f));
    const bytes = item.bytes !== null && here.length ? here.reduce((b, f) => f.replace(b, item.charset), item.bytes) : item.bytes;
    const isAltered = bytes !== item.bytes;
    if (isAltered) altered.add(url);
    return [{ ...entry, url, responseHeaders: headers, ...(isAltered ? { body: Buffer.from(bytes!, "latin1"), size: -1 } : {}) }];
  });
  if (page.some((p) => refusals.get(p) !== null)) return null;
  const start = addressOf(new URL(recording.page));
  const { manifest, files } = sanitize(entries, {
    id, page: start.url, staticHosts: [...new Set(entries.map((e) => e.url.host))], apiHosts: [], originals: (url) => queries.get(url)!, cookies: (url) => cookies.get(url) ?? "",
  });

  const nameOf = (name: string): string | null => (isRefused(mask(name)) || (names.has(name) && answers.name !== "keep") ? null : mask(name));
  const named = <T extends { name: string }>(it: T): Omit<T, "name"> & { name: string | null } => ({ ...it, name: nameOf(it.name) });
  const element = (e: SeenElement | null): StoredElement | null => e && { ...named(e), within: e.within.map(named) };
  const began = items[0]!.startedAtMs;
  const steps = recording.steps.map(({ atMs, url, before, action, after }): StoredStep => ({
    atMs: Math.round(atMs - began), address: addressOf(documentUrl(url)), before: element(before),
    action: action.kind === "click" ? { kind: "click", target: element(action.target) } : action,
    after: after.kind === "focus" ? { kind: "focus", element: element(after.element), sameElement: after.sameElement, address: addressOf(documentUrl(after.url)), dialogs: after.dialogs.map(named) } : after,
  }));
  const paths = new Set([...altered].map((url) => url.origin + url.pathname));
  const file: RecordingFile = {
    schema: "ba-lab/recording@1", start, environment: recording.environment, steps,
    leftOut: items.flatMap((i) => { const reason = refusals.get(i)!; return reason ? [{ method: i.entry.method, url: listed(i.entry.url), reason }] : []; }),
    altered: [...new Set(manifest.assets.filter((a) => paths.has(a.url) && !a.sizeMatchesOriginal).map((a) => a.path))],
  };
  requireClean({ manifest, files, file }, keepsConsent, secrets, refused.map((r) => r.value));
  return { manifest, files, file };
}

/** The last look before anything is written. It does not trust the steps before it, and finding something is a fault of this program. */
function requireClean({ manifest, files, file }: Composed, keepsConsent: boolean, secrets: readonly Finder[], refused: readonly Finder[]): void {
  const fault = () => new Error("Something that must not be written is still in the result");
  const written = JSON.stringify([manifest, file]);
  for (const { value } of secrets) if (written.includes(JSON.stringify(value).slice(1, -1)) || written.includes(encodeURIComponent(value))) throw fault();
  const addresses = [file.start, ...file.steps.flatMap((s) => [s.address, ...(s.after.kind === "focus" ? [s.after.address] : [])])];
  const texts = [
    ...manifest.assets.flatMap((a) => addressTexts(new URL(a.url), a.request?.query ?? [], a.headers["location"])),
    ...[...file.leftOut, ...manifest.excluded].map((l) => decoded(new URL(l.url).pathname)),
    ...addresses.flatMap((a) => [decoded(new URL(a.url).pathname), a.hash, ...a.query.flat()]),
    ...file.steps.flatMap(({ before, action, after }) => [
      ...[before, action.kind === "click" ? action.target : null, after.kind === "focus" ? after.element : null].flatMap((e) => (e ? [e, ...e.within] : [])),
      ...(after.kind === "focus" ? after.dialogs : []),
    ]).map((e) => e.name),
  ].filter((t) => t !== null).join("\n");
  if (refused.some((f) => f.in(bytesOf(texts)))) throw fault();
  // Files that are the same for everybody may contain an ordinary word that somebody also entered. A secret is in none.
  for (const body of files.values()) {
    const bytes = body.toString("latin1");
    if (secrets.some((s) => bytes.includes(bytesOf(s.value)))) throw fault();
  }
  // No cookie is written, except one with a consent that the person keeps.
  const cookies = manifest.assets.flatMap((a) => a.headers["set-cookie"]?.split("\n") ?? []);
  if (cookies.some((c) => !keepsConsent || consentCookies(c)[0] !== c)) throw fault();
}
