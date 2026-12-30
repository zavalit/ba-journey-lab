import path from "node:path";
import { CaptureError, inventory, openCapture } from "../index.ts";

const args = process.argv.slice(2).filter((a) => a !== "--");
const every = args.includes("--all");
const [target] = args.filter((a) => a !== "--all");
try {
  if (!target) throw new CaptureError("Usage: pnpm capture:inspect -- <capture-dir> [--all]");
  const capture = openCapture(path.resolve(process.env["INIT_CWD"] ?? ".", target));
  const { source, id, origin } = capture.manifest;
  const { environment: env } = source;
  console.log(`${id} (${origin})\n  page ${source.page}\n  captured ${source.capturedOn}, Chrome ${env.chrome}, ${env.platform}, ${env.language}`);
  const found = inventory(capture);
  console.log(`  ${found.assets} files, ${(found.bytes / 1e6).toFixed(1)} MB, all digests match; ${found.endpoints} API shapes`);
  for (const [type, count] of Object.entries(found.byType)) console.log(`    ${String(count).padStart(4)} ${type}`);
  const list = (title: string, items: readonly string[]) => {
    console.log(`  ${title}: ${items.length || "none"}`);
    for (const item of items) console.log(`    ${item}`);
  };
  // Lazy chunks and font alternatives are normal gaps, so they are counted per referring file unless all are asked for.
  if (every) list("Referenced but not captured", found.missing.map((m) => `${m.url}\n      from ${m.from}`));
  else {
    const groups = new Map<string, number>();
    for (const m of found.missing) {
      const kind = /\.js$/.test(m.url) ? "script chunks" : /\.(woff2?|ttf|eot|svg)$/.test(m.url) && /\.css$/.test(m.from) ? "font alternatives" : "other files";
      const key = `${kind} referred to by ${new URL(m.from).pathname}`;
      groups.set(key, (groups.get(key) ?? 0) + 1);
    }
    list(`Referenced but not captured (${found.missing.length} files; --all lists them)`, [...groups].map(([k, n]) => `${String(n).padStart(3)} ${k}`));
  }
  list("Bodies missing or contradictory", found.missingBodies);
  list("Stored length differs from the original", found.sizeDiffers);
  list("Hosts outside the capture", found.externalHosts);
  list("Documents to read by eye before use", found.documentsToReview);
  list("Field names to review", found.keysToReview);
} catch (error) {
  console.error(error instanceof CaptureError ? error.message : error);
  process.exitCode = 1;
}
