import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { within } from "./location.ts";
import { CaptureError, type Asset, type Manifest } from "./model.ts";

export const manifestName = "manifest.json";

/** Writes a capture once. Its files are read-only afterwards, and an existing capture is never replaced. */
export function writeCapture(directory: string, manifest: Manifest, files: ReadonlyMap<string, Buffer>): void {
  if (existsSync(directory)) throw new CaptureError(`A capture already exists at ${directory}`);
  const draft = `${directory}.partial`;
  rmSync(draft, { recursive: true, force: true });
  for (const [relative, body] of files) {
    const target = within(draft, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, body, { flag: "wx" });
    chmodSync(target, 0o444);
  }
  writeFileSync(path.join(draft, manifestName), JSON.stringify(manifest, null, 2) + "\n", { mode: 0o444 });
  renameSync(draft, directory);
}

export type Capture = Readonly<{ directory: string; manifest: Manifest; read(asset: Asset): Buffer }>;

/** Opens a capture and checks every file against its recorded digest before anything uses it. */
export function openCapture(directory: string): Capture {
  const file = path.join(directory, manifestName);
  if (!existsSync(file)) throw new CaptureError(`No capture at ${directory}`);
  const manifest = JSON.parse(readFileSync(file, "utf8")) as Manifest;
  if (manifest.schema !== "ba-lab/capture@1") throw new CaptureError("Unsupported capture schema");
  const bodies = new Map<string, Buffer>();
  for (const asset of manifest.assets) {
    const target = within(directory, asset.path);
    if (!existsSync(target)) throw new CaptureError(`Missing file ${asset.path}`);
    const body = readFileSync(target);
    if (createHash("sha256").update(body).digest("hex") !== asset.sha256) throw new CaptureError(`Changed file ${asset.path}`);
    bodies.set(asset.path, body);
  }
  return { directory, manifest, read: (asset) => bodies.get(asset.path)! };
}

/** Adds files a first capture lacks. What an earlier capture holds is never replaced by a later one. */
export function layer(base: Capture, ...supplements: readonly Capture[]): Capture {
  const known = new Set(base.manifest.assets.map((a) => a.url));
  const owner = new Map<Asset, Capture>();
  const assets = [...base.manifest.assets];
  for (const supplement of supplements)
    for (const asset of supplement.manifest.assets) {
      if (known.has(asset.url)) continue;
      known.add(asset.url);
      owner.set(asset, supplement);
      assets.push(asset);
    }
  return { ...base, manifest: { ...base.manifest, assets }, read: (asset) => (owner.get(asset) ?? base).read(asset) };
}
