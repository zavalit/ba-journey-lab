import { createHash } from "node:crypto";
import { assetPath, contentPath, isIdentifier, maskPath } from "./location.ts";
import { CaptureError, type Asset, type Endpoint, type Excluded, type ExclusionReason, type Manifest, type Query, type Shape } from "./model.ts";
import { type HarEntry } from "./har.ts";
import { shapeOf } from "./shape.ts";

export type Sanitized = Readonly<{ manifest: Manifest; files: ReadonlyMap<string, Buffer> }>;
export type Options = Readonly<{ id: string; page: string; staticHosts: readonly string[]; apiHosts: readonly string[];
  /**
   * For a recording of somebody who was not signed in: every answer is the site's own and stays as it was, one for each
   * request. Says which values of a query may be written.
   */
  originals?: (url: URL) => Query;
  /** Cookies that an answer may still set, as lines of `set-cookie`. Without this, and in every other kind of recording, there are none. */
  cookies?: (url: URL) => string;
}>;

const keptHeaders = [
  "content-type", "content-security-policy", "content-security-policy-report-only", "referrer-policy", "permissions-policy",
  "cross-origin-opener-policy", "cross-origin-embedder-policy", "cross-origin-resource-policy", "x-content-type-options",
];

const isJson = (e: HarEntry) => /[/+]json$|graphql/.test(e.mimeType);
const isStatic = (e: HarEntry): boolean =>
  /^(text\/(html|css|javascript|plain)|application\/(x-)?javascript|font\/|image\/|application\/(font|vnd\.ms-fontobject))/.test(e.mimeType) ||
  // JSON from a static host is a file only when it is addressed as one.
  (isJson(e) && /\.json$/.test(e.url.pathname));

function parseJson(body: Buffer): Readonly<{ ok: true; value: unknown } | { ok: false }> {
  try {
    return { ok: true, value: JSON.parse(body.toString("utf8")) };
  } catch {
    return { ok: false };
  }
}

const bare = (url: URL): string => url.origin + url.pathname;
const masked = (url: URL): string => url.origin + maskPath(url.pathname);

function endpoint(e: HarEntry): Endpoint {
  let response: Endpoint["response"] = null;
  let reviewKeys: readonly string[] = [];
  if (e.body && isJson(e)) {
    const parsed = parseJson(e.body);
    if (parsed.ok) ({ shape: response, reviewKeys } = shapeOf(parsed.value));
    else response = { kind: "unknown" };
  }
  return {
    method: e.method, url: masked(e.url), queryKeys: [...new Set(e.url.searchParams.keys())].sort(),
    status: e.status, mimeType: e.mimeType, response, reviewKeys,
  };
}

/** Separates original frontend files from everything a person's session left in the recording. */
export function sanitize(entries: readonly HarEntry[], options: Options): Sanitized {
  const files = new Map<string, Buffer>();
  const assets: Asset[] = [];
  const endpoints = new Map<string, Endpoint>();
  const excluded: Excluded[] = [];
  const exclude = (e: HarEntry, reason: ExclusionReason) => excluded.push({ url: masked(e.url), method: e.method, reason });

  const headersOf = (e: HarEntry, names: readonly string[]) => Object.fromEntries(names.flatMap((n) => (e.responseHeaders.has(n) ? [[n, e.responseHeaders.get(n)!]] : [])));
  const latest = new Map<string, Asset>();
  const keepOriginal = (e: HarEntry, query: Query): void => {
    const body = e.body ?? Buffer.alloc(0);
    const sha256 = createHash("sha256").update(body).digest("hex");
    const cookies = options.cookies?.(e.url);
    const asset: Asset = {
      url: bare(e.url), path: contentPath(e.url, sha256), sha256, bytes: body.length, mimeType: e.mimeType, status: e.status,
      headers: { ...headersOf(e, [...keptHeaders, "location"]), ...(cookies && { "set-cookie": cookies }) }, sizeMatchesOriginal: e.size === body.length, request: { method: e.method, query },
    };
    const request = JSON.stringify([asset.url, asset.request]);
    const before = latest.get(request);
    if (before?.sha256 === sha256 && before.status === asset.status && before.headers["set-cookie"] === asset.headers["set-cookie"]) {
      exclude(e, "duplicate");
      return;
    }
    latest.set(request, asset);
    files.set(asset.path, body);
    assets.push(asset);
  };

  for (const e of entries) {
    if (e.method === "OPTIONS") exclude(e, "preflight");
    else if (options.originals) {
      if (e.body === null && e.size > 0) exclude(e, "missing-body");
      else keepOriginal(e, options.originals(e.url));
    }
    else if (options.apiHosts.includes(e.url.host) || (options.staticHosts.includes(e.url.host) && !isStatic(e) && isJson(e))) {
      const found = endpoint(e);
      const key = `${found.method} ${found.url} ${found.queryKeys.join()}`;
      if (endpoints.has(key)) exclude(e, "duplicate");
      else endpoints.set(key, found);
    } else if (!options.staticHosts.includes(e.url.host)) exclude(e, "host-not-allowed");
    else if (e.method !== "GET" || e.status !== 200 || !isStatic(e)) exclude(e, "not-successful");
    else if (e.body === null && e.size > 0) exclude(e, "missing-body");
    else {
      const path = assetPath(e.url);
      const body = e.body ?? Buffer.alloc(0);
      const known = files.get(path);
      if (known) exclude(e, known.equals(body) ? "duplicate" : "conflicting-duplicate");
      else {
        files.set(path, body);
        assets.push({
          url: bare(e.url), path, bytes: body.length, mimeType: e.mimeType, status: e.status,
          sha256: createHash("sha256").update(body).digest("hex"),
          headers: headersOf(e, keptHeaders),
          sizeMatchesOriginal: e.size === body.length,
        });
      }
    }
  }
  const agent = entries.map((e) => e.requestHeaders.get("user-agent")).find((a) => a !== undefined) ?? "";
  const language = entries.map((e) => e.requestHeaders.get("accept-language")).find((a) => a !== undefined);
  return {
    files,
    manifest: {
      schema: "ba-lab/capture@1", id: options.id, origin: "reviewed-capture",
      source: {
        page: options.page,
        capturedOn: entries[0]?.startedDateTime.slice(0, 10) ?? "unknown",
        environment: {
          chrome: /Chrome\/(\d+)/.exec(agent)?.[1] ?? null,
          platform: /Macintosh|Windows|Linux|Android|iPhone/.exec(agent)?.[0] ?? null,
          language: language?.split(",")[0] ?? null,
        },
      },
      allowedHosts: options.staticHosts, assets, endpoints: [...endpoints.values()], excluded,
    },
  };
}

/** Refuses a recording of some other page, which would otherwise be stored under a name that promises this one. */
export function requirePage({ source, assets }: Manifest): void {
  if (assets.some((a) => a.url === source.page)) return;
  const documents = assets.filter((a) => a.mimeType.startsWith("text/html")).map((a) => `\n  ${masked(new URL(a.url))}`);
  throw new CaptureError(`Nothing was written, because this recording does not contain ${source.page}\nPages it contains:${documents.join("") || " none"}`);
}

/** Whole path segments, query keys and field names of the API. */
function structuralNames(entries: readonly HarEntry[], apiHosts: readonly string[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const e of entries) {
    if (!apiHosts.includes(e.url.host)) continue;
    for (const s of maskPath(e.url.pathname).split("/")) names.add(s);
    for (const k of e.url.searchParams.keys()) for (const part of k.split(/[[\]]/)) names.add(part);
    const visit = (shape: Shape): void => {
      if (shape.kind === "array") visit(shape.items);
      if (shape.kind === "union") shape.of.forEach(visit);
      if (shape.kind === "object") for (const [k, f] of Object.entries(shape.fields)) { names.add(k); visit(f.shape); }
    };
    const { response } = endpoint(e);
    if (response) visit(response);
  }
  return names;
}

export type Leak = Readonly<{ source: string; file: string; severity: "blocking" | "explained" }>;

/** Query parameters that name an application or a page. The frontend ships their values to every visitor. */
const namingParameters = ["iss", "client_id", "scope"];

/** Files that are the same for every visitor. */
export const isShared = (file: string): boolean => /\.(js|css|svg|woff2?|png|jpe?g|webp|ico)$/.test(file);

const occursAsWord = (value: string, text: string): boolean =>
  new RegExp(`(?<![\\p{L}\\p{N}])${value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(text);

/** Traces that only a login leaves. A recording with one of them cannot pass as signed out. */
export function loginTraces(entries: readonly HarEntry[], apiHosts: readonly string[]): readonly string[] {
  const parameters = ["code", "state", "session_state", "id_token", "access_token", "SAMLResponse"];
  return entries.flatMap((e, i) => [
    ...(/^(sso|login|auth|idp)\./.test(e.url.host) ? ["request to a login server"] : []),
    ...parameters.filter((p) => e.url.searchParams.has(p)).map((p) => `query ${p}`),
    ...["authorization", "cookie"].filter((h) => e.requestHeaders.has(h)).map((h) => `header ${h}`),
    ...(apiHosts.includes(e.url.host) && maskPath(e.url.pathname) !== e.url.pathname ? ["API address of a single record"] : []),
  ].map((trace) => `entry ${i} ${trace}`));
}

export type LeakContext = Readonly<{
  /** Texts recorded signed out. Their words are not personal. */
  publicText?: string;
  /** Nobody was signed in, so what addresses contain belongs to the page. Only valid without `loginTraces`. */
  signedOut?: boolean;
  /** More query parameters that name an application or a page on this site. */
  names?: readonly string[];
}>;

/** A value that a computer made up: a token, a session or a number of a record. Never a word or a name of several words. */
export const looksRandom = (value: string): boolean =>
  /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.test(value) || value.split(/[^\p{L}\p{N}]+/u).some((part) =>
    /^\d{9,}$/.test(part) || /^(?=.*\d)[0-9a-f]{12,}$/i.test(part) || (part.length >= 10 && (part.match(/\d(?=\p{L})|\p{L}(?=\d)/gu) ?? []).length >= 2) ||
    (part.length >= 20 && /\d/.test(part) && /[a-z]/.test(part) && /[A-Z]/.test(part)));

const decoded = (value: string): readonly string[] => {
  try {
    return [...new Set([value, decodeURIComponent(value)])];
  } catch {
    return [value];
  }
};

/**
 * What identifies the session of the browser: each cookie, and what requests carry to prove who they are. A cookie that is an
 * ordinary word counts only if its name says that it belongs to a session.
 */
export function sessionSecrets(entries: readonly HarEntry[]): ReadonlyMap<string, string> {
  const secrets = new Map<string, string>();
  const note = (value: string, source: string): void => {
    for (const v of decoded(value)) if (!secrets.has(v)) secrets.set(v, source);
  };
  const cookie = (text: string, source: string): void => {
    const [, name = "", raw = ""] = /^\s*([^=]*)=(.*?)\s*$/s.exec(text) ?? [];
    const value = raw.replace(/^"(.*)"$/, "$1");
    if (looksRandom(value) ? value.length >= 8 : value.length >= 6 && /sess|sid$|auth|token/i.test(name)) note(value, `${source} ${name}`);
  };
  entries.forEach((e, i) => {
    for (const [name, value] of e.requestHeaders) {
      const source = `entry ${i} header ${name}`;
      if (name === "cookie") for (const pair of value.split(";")) cookie(pair, source);
      else if (name === "authorization" || /token|api-key|session/.test(name)) {
        const credential = value.replace(/^\w+\s+(?=\S{6,}$)/, "");
        if (credential.length >= 6) note(credential, source);
      }
    }
    for (const line of (e.responseHeaders.get("set-cookie") ?? "").split("\n")) cookie(line.split(";")[0]!, `entry ${i} header set-cookie`);
  });
  return secrets;
}

/**
 * Searches sanitized output for values that only the recorded session knew.
 * A response value is explained inside a script or stylesheet, which is the same for every visitor, and when it is a
 * word of `publicText`. Session secrets are never explained. Neither are values and identifiers from addresses,
 * unless the whole recording was made signed out.
 */
export function findLeaks(
  entries: readonly HarEntry[], output: ReadonlyMap<string, Buffer>, apiHosts: readonly string[], { publicText = "", signedOut = false, names: naming = [] }: LeakContext = {},
): readonly Leak[] {
  if (signedOut && loginTraces(entries, apiHosts).length > 0) throw new CaptureError("This recording contains traces of a login");
  const secrets = new Map<string, string>();
  const addressed = signedOut ? new Map<string, string>() : secrets;
  const values = new Map<string, string>();
  // Names of applications, pages and kinds of record. Another field may repeat one without making it private.
  const names = new Set<string>();
  const note = (into: Map<string, string>, value: string, source: string, min: number) => {
    if (value.length >= min && !into.has(value)) into.set(value, source);
  };
  entries.forEach((e, i) => {
    const at = `entry ${i}`;
    // Query values on a document address may come from the sign-in, so an unknown one is a secret.
    const address = (url: URL, from: string): void => {
      for (const s of url.pathname.split("/")) if (isIdentifier(s)) note(addressed, s, `${from} path identifier`, 5);
      note(addressed, url.hash.slice(1), `${from} fragment`, 6);
      for (const [k, v] of url.searchParams) {
        const source = `${from} query ${k}`;
        if ((namingParameters.includes(k) || naming.includes(k)) && !isIdentifier(v)) names.add(v);
        else if (/^https?:/.test(v) && URL.canParse(v)) address(new URL(v), source);
        else if (k === "v" && !signedOut) note(values, v, source, 6); // a version marker, expected in scripts only
        else note(addressed, v, source, 6);
      }
    };
    if (!apiHosts.includes(e.url.host)) address(e.url, at);
    else {
      // Those on an API are mostly field lists from the frontend.
      for (const [k, v] of e.url.searchParams) note(values, v, `${at} query ${k}`, 8);
      for (const s of e.url.pathname.split("/")) if (isIdentifier(s)) note(secrets, s, `${at} path identifier`, 5);
    }
    for (const [n, v] of e.requestHeaders) {
      if (/^(cookie|authorization)$|token/.test(n)) note(secrets, v, `${at} header ${n}`, 6);
      if (n === "x-api-key") note(values, v, `${at} header ${n}`, 6);
    }
    for (const v of (e.responseHeaders.get("set-cookie") ?? "").split("\n")) note(secrets, v, `${at} header set-cookie`, 6);
    if (!apiHosts.includes(e.url.host) || !e.body || !isJson(e)) return;
    const walk = (v: unknown, p: string): void => {
      if (typeof v === "string") note(values, v, `${at} ${maskPath(e.url.pathname)} ${p}`, 4);
      else if (typeof v === "number" && Math.abs(v) > 9999) note(values, String(v), `${at} ${maskPath(e.url.pathname)} ${p}`, 5);
      else if (Array.isArray(v)) v.forEach((x) => walk(x, `${p}[]`));
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${p}.${isIdentifier(k) ? "<dynamic>" : k}`);
    };
    // JSON:API names the kind of each record next to its id. What the record says stands under `attributes`.
    const kinds = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(kinds);
      else if (v && typeof v === "object") {
        if ("id" in v && "type" in v && typeof v.type === "string" && !isIdentifier(v.type)) names.add(v.type);
        for (const [k, x] of Object.entries(v)) if (k !== "attributes" && k !== "meta") kinds(x);
      }
    };
    const parsed = parseJson(e.body);
    if (parsed.ok) walk(parsed.value, "$");
    else note(values, e.body.toString("utf8"), `${at} body`, 6);
    if (parsed.ok && e.mimeType.startsWith("application/vnd.api+json")) kinds(parsed.value);
  });
  // One cookie of many may turn up without the others. A key of the application is known to every visitor.
  for (const [value, source] of sessionSecrets(entries)) if (!source.endsWith("x-api-key")) note(secrets, value, source, 6);
  for (const name of names) {
    secrets.delete(name);
    values.delete(name);
  }
  // A value may coincide with a name the manifest needs, as a kind of record does with the path that serves it.
  const structure = [...structuralNames(entries, apiHosts)];
  const isExplained = (value: string, file: string) =>
    isShared(file) || (file === "manifest.json" && structure.some((n) => n.includes(value))) || (!isIdentifier(value) && occursAsWord(value, publicText));
  const leaks: Leak[] = [];
  for (const [file, body] of output) {
    for (const [secret, source] of secrets) if (body.includes(secret)) leaks.push({ source, file, severity: "blocking" });
    for (const [value, source] of values) if (body.includes(value)) leaks.push({ source, file, severity: isExplained(value, file) ? "explained" : "blocking" });
    if (signedOut) for (const [value, source] of addressed) if (body.includes(value)) leaks.push({ source, file, severity: "explained" });
  }
  return leaks;
}
