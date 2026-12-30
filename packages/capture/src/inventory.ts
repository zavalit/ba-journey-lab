import type { Capture } from "./store.ts";

export type Reference = Readonly<{ url: string; from: string }>;
export type Inventory = Readonly<{
  assets: number;
  bytes: number;
  byType: Readonly<Record<string, number>>;
  sizeDiffers: readonly string[];
  missingBodies: readonly string[];
  /** Files on a captured host that a captured file refers to and that the capture lacks. */
  missing: readonly Reference[];
  /** Hosts that captured markup or styles load from and that lie outside the capture. */
  externalHosts: readonly string[];
  documentsToReview: readonly string[];
  endpoints: number;
  keysToReview: readonly string[];
}>;

/** Relative module and chunk references, including the ids a Stencil loader turns into file names. */
function scriptReferences(source: string): readonly string[] {
  const found = new Set<string>();
  for (const m of source.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'](\.{1,2}\/[^"'`$]+\.js)["']/g)) found.add(m[1]!);
  for (const m of source.matchAll(/\[\s*"(p-[0-9a-f]{8})"\s*,\s*\[\[/g)) found.add(`./${m[1]!}.entry.js`);
  return [...found];
}
const styleReferences = (source: string): readonly string[] =>
  [...source.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1]!).filter((u) => !/^(data:|#|%23)/.test(u));
const markupReferences = (source: string): readonly string[] =>
  [...source.matchAll(/<(?:script|img|link|iframe|source)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)].map((m) => m[1]!);

/** The address that relative references in a document start from. */
const baseOf = (source: string, url: string): string => new URL(/<base\b[^>]*?\bhref=["']([^"']+)["']/i.exec(source)?.[1] ?? "", url).href;

export function inventory(capture: Capture): Inventory {
  const { assets, endpoints, excluded, allowedHosts } = capture.manifest;
  const known = new Set(assets.map((a) => a.url));
  const missing = new Map<string, Reference>();
  const external = new Set<string>();
  const byType: Record<string, number> = {};
  for (const asset of assets) {
    byType[asset.mimeType] = (byType[asset.mimeType] ?? 0) + 1;
    const html = /html/.test(asset.mimeType);
    const source = html || /javascript|css/.test(asset.mimeType) ? capture.read(asset).toString("utf8") : "";
    const base = html ? baseOf(source, asset.url) : asset.url;
    const references = html ? markupReferences(source) : /css/.test(asset.mimeType) ? styleReferences(source) : scriptReferences(source);
    for (const reference of references) {
      if (!URL.canParse(reference, base)) continue;
      const url = new URL(reference, base);
      if (!/^https?:$/.test(url.protocol)) continue;
      const bare = url.origin + url.pathname;
      if (!allowedHosts.includes(url.host)) external.add(url.host);
      else if (!known.has(bare) && !missing.has(bare)) missing.set(bare, { url: bare, from: asset.url });
    }
  }
  return {
    assets: assets.length, bytes: assets.reduce((n, a) => n + a.bytes, 0), byType,
    sizeDiffers: assets.filter((a) => !a.sizeMatchesOriginal).map((a) => a.url),
    missingBodies: excluded.filter((e) => e.reason === "missing-body" || e.reason === "conflicting-duplicate").map((e) => `${e.url} (${e.reason})`),
    missing: [...missing.values()], externalHosts: [...external].sort(),
    documentsToReview: assets.filter((a) => /html|json/.test(a.mimeType)).map((a) => a.url),
    endpoints: endpoints.length, keysToReview: endpoints.flatMap((e) => e.reviewKeys.map((k) => `${e.url} ${k}`)),
  };
}
