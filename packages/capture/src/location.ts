import path from "node:path";
import { CaptureError } from "./model.ts";

/** Where an address is stored below `assets/`. Refuses anything that could leave that directory. */
export function assetPath(url: URL): string {
  const segments = url.pathname.split("/").slice(1).map((segment) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new CaptureError("Unsafe address: undecodable path segment");
    }
    if (decoded === ".." || decoded === "." || /[/\\\0]/.test(decoded))
      throw new CaptureError("Unsafe address: a path segment leaves its directory");
    return decoded;
  });
  // An address may be both a document and a directory, so documents get a name of their own.
  if (segments.at(-1) === "") segments[segments.length - 1] = "__index";
  return path.posix.join("assets", url.host.replace(":", "_"), ...segments);
}

/** Where an answer is stored that may share its address with others. The content names it, so no address can lead astray. */
export function contentPath(url: URL, sha256: string): string {
  const [, stem = "", ending = ""] = /([^/]*?)(\.[a-z0-9]{2,5})?$/i.exec(url.pathname) ?? [];
  const readable = stem.replace(/%[0-9a-f]{2}/gi, "").replace(/[^\w-]+/g, "").slice(0, 40);
  // On most Macs and on Windows, names that differ in their case only are the same file.
  return `assets/${sha256.slice(0, 16)}${readable && `-${readable}`}${ending}`.toLowerCase();
}

/** Resolves a stored path and proves that it stays inside the capture. */
export function within(root: string, relative: string): string {
  const full = path.resolve(root, relative);
  if (path.isAbsolute(relative) || !full.startsWith(path.resolve(root) + path.sep))
    throw new CaptureError("Unsafe path: outside the capture directory");
  return full;
}

/** Replaces path segments that identify a person, case or office. */
export const maskPath = (pathname: string): string =>
  pathname
    .split("/")
    .map((s) => (isIdentifier(s) ? "{id}" : s))
    .join("/");

export const isIdentifier = (segment: string): boolean =>
  !/\.[a-z0-9]{2,5}$/i.test(segment) &&
  (/\d{4,}/.test(segment) || /^[0-9a-f-]{32,}$/i.test(segment) || (segment.length >= 24 && /\d/.test(segment)));
