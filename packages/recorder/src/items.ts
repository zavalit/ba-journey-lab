import { isUtf8 } from "node:buffer";
import type { HarEntry } from "@ba-lab/capture";
import { toHarEntries } from "./entries.ts";
import type { Recording } from "./intake.ts";
import type { Missing } from "./protocol.ts";
import { bytesOf, charsetOf, type Bytes, type Charset, type Finder } from "./values.ts";

/** One request with its answer, prepared for the search. */
export type Item = Readonly<{
  entry: HarEntry;
  startedAtMs: number;
  kind: string;
  /** Whether its headers are complete, so that a cookie would show. */
  rawHeaders: boolean;
  /** Why there is no usable answer. */
  lost: Missing | "partial" | null;
  /** Null if there is none, or if it is binary and the same for everybody. */
  bytes: Bytes | null;
  charset: Charset;
  /** Only in a text can something be replaced. */
  isText: boolean;
  /** The site declares it the same for everybody, or it is code. */
  shared: boolean;
  /** An image, a document or anything else that has to be looked at. */
  isMedia: boolean;
  /** What the request itself says: its path, the values of its query, and its body. */
  asked: Bytes;
  location: Bytes;
}>;

const textual = /^text\/|[/+](json|xml|javascript|x-javascript|ecmascript|graphql|x-ndjson|x-www-form-urlencoded)$|graphql/;
const code = /javascript|ecmascript|^text\/css|font|wasm/;

export const decoded = (text: string): string => {
  try { return decodeURIComponent(text); } catch { return text; }
};

/** The address of a document. A frame may be without one. */
export const documentUrl = (address: string): URL => URL.parse(address) ?? new URL("about:blank");

/** The function that a request names and its answer calls. Such a script is an answer in disguise. */
export function callbackIn({ url, body }: Pick<HarEntry, "url" | "body">): string | undefined {
  const start = body?.subarray(0, 400).toString("latin1") ?? "";
  return [...url.searchParams.values()].find((v) => v.length > 1 && start.includes(`${v}(`));
}

function isShared({ url, responseHeaders, mimeType, body }: HarEntry): boolean {
  const cache = (responseHeaders.get("cache-control") ?? "").toLowerCase();
  if (/private|no-store/.test(cache) || /cookie|authorization|\*/i.test(responseHeaders.get("vary") ?? "")) return false;
  if (code.test(mimeType)) return callbackIn({ url, body }) === undefined;
  return !/no-cache/.test(cache) && /public|immutable|max-?age=0*[1-9]/.test(cache);
}

/** In the order of the requests, in which a replay asks for them again. */
export function itemsOf(recording: Recording): readonly Item[] {
  const entries = toHarEntries(recording);
  return recording.resources.map(({ resource: { kind, startedAtMs, rawHeaders, missing, response } }, i): Item => {
    const entry = entries[i]!;
    const { url, body, mimeType, requestBody, responseHeaders } = entry;
    const contentType = responseHeaders.get("content-type") ?? "";
    const wide = /utf-16/i.test(contentType);
    const isText = !wide && (textual.test(mimeType) || (body !== null && !body.includes(0) && isUtf8(body)));
    const shared = isShared(entry);
    const inPage = mimeType === "text/html" && !/charset/i.test(contentType) ? (body?.subarray(0, 1024).toString("latin1") ?? "") : "";
    return {
      entry, startedAtMs, kind, rawHeaders, shared, isText, charset: charsetOf(contentType || inPage) === "latin1" ? "latin1" : charsetOf(inPage),
      lost: missing ?? (response === null ? "failed" : response.status === 206 ? "partial" : null),
      bytes: body && (isText || !shared) ? body.toString("latin1") : null,
      isMedia: !shared && body !== null && body.length > 100 && !code.test(mimeType) && (!isText || mimeType.startsWith("image/")),
      asked: bytesOf([decoded(url.pathname), ...[...url.searchParams].flat(), decoded(url.hash), requestBody ?? ""].join("\n")),
      location: bytesOf(responseHeaders.get("location") ?? ""),
    };
  }).sort((a, b) => a.startedAtMs - b.startedAtMs);
}

/** A file that is the same for everybody cannot know what belongs to one visitor, unless that was part of the question. */
export const mayHold = (item: Item, value: Finder): boolean => !item.shared || value.in(item.asked);
export const holds = (item: Item, value: Finder): boolean =>
  mayHold(item, value) && ((item.bytes !== null && value.in(item.bytes, item.charset)) || value.in(item.location));

/** The page and the redirects that led to it. Empty if the recording does not begin with it. */
export function pageOf(items: readonly Item[]): readonly Item[] {
  const chain: Item[] = [];
  let next: string | null = items[0]?.kind === "Document" ? items[0].entry.url.href : null;
  for (const item of items) {
    if (next === null || item.kind !== "Document" || item.entry.url.href.split("#")[0] !== next.split("#")[0]) continue;
    chain.push(item);
    const to: string | undefined = item.entry.status >= 300 && item.entry.status < 400 ? item.entry.responseHeaders.get("location") : undefined;
    next = to && URL.canParse(to, item.entry.url) ? new URL(to, item.entry.url).href : null;
  }
  return chain;
}
