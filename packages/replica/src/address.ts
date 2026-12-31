import { fits } from "@ba-lab/local-runtime";
import type { Address } from "@ba-lab/recorder";

/** An address that can be opened. A value that was left open stays empty. */
export function openable({ url, query, hash }: Address): string {
  const result = new URL(url);
  if (query.length) result.search = String(new URLSearchParams(query.map(([k, v]) => [k, v ?? ""])));
  if (hash) result.hash = hash;
  return result.href;
}

const plain = (text: string): string => { try { return decodeURIComponent(text); } catch { return text; } };

/** Whether a document is the recorded one. */
export function isAt(address: Address, href: string): boolean {
  const url = URL.parse(href);
  if (!url) return false;
  if (url.origin === "null") return url.protocol === address.url;
  return url.origin + url.pathname === address.url && fits(url.searchParams, address.query);
}
export const isExactlyAt = (address: Address, href: string): boolean =>
  isAt(address, href) && (address.hash === null || address.hash === plain(new URL(href).hash.slice(1)));

/** An address as a report shows it. */
export const shown = ({ url, query, hash }: Address): string =>
  url + (query.length ? `?${query.map(([k, v]) => `${k}=${v ?? "…"}`).join("&")}` : "") + (hash === "" ? "" : `#${hash ?? "…"}`);
