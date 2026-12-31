import type { Asset, Capture } from "@ba-lab/capture";
import type { Fixture } from "@ba-lab/fixtures";
import { createHash } from "node:crypto";

export type File = Readonly<{ body: string | Buffer; type?: string; status?: number; headers?: Readonly<Record<string, string>> }>;
export const sha256 = (body: string | Buffer): string => createHash("sha256").update(body).digest("hex");

/** An invented website, given to the lab's proxy as if it had been captured. An address without a query answers any. */
export function site(files: Readonly<Record<string, File>>): Capture {
  const assets: Asset[] = Object.entries(files).map(([address, { body, type = "text/html", status = 200, headers }]) => ({
    url: address.split("?")[0]!, path: address, ...(address.includes("?") && { request: { method: "GET", query: [...new URL(address).searchParams] } }), sha256: sha256(body), bytes: Buffer.byteLength(body), mimeType: type, status, headers: { "content-type": type, ...headers }, sizeMatchesOriginal: true,
  }));
  return {
    directory: "",
    manifest: {
      schema: "ba-lab/capture@1", id: "recorder-sample", origin: "project-sample", allowedHosts: [], assets, endpoints: [], excluded: [],
      source: { page: assets[0]!.path, capturedOn: "2026-12-31", environment: { chrome: null, platform: null, language: null } },
    },
    read: (asset) => Buffer.from(files[asset.path]!.body),
  };
}
export const nobody = (): Fixture => ({ name: "nobody", condition: "Signed out", seed: null, routes: [] });
