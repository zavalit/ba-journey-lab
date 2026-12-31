import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CaptureError, decodeHar, findLeaks, isShared, loginTraces, manifestName, openCapture, requirePage, sanitize, writeCapture } from "@ba-lab/capture";

const captures = fileURLToPath(new URL("../.private/captures/", import.meta.url));
/** What the first captures of this lab came from. */
const staticHosts = ["web.arbeitsagentur.de", "www.arbeitsagentur.de"];
const apiHost = "rest.arbeitsagentur.de";
const usage = `Usage: pnpm capture:sanitize -- <raw.har> <capture-id> --page <url>
  --static-host <host>  host whose files are kept (repeatable; default web. and www.arbeitsagentur.de)
  --api-host <host>     host whose responses are reduced to names and types (repeatable; default rest.arbeitsagentur.de)
  --public-text <id>    earlier capture recorded signed out; words in its text files are not treated as personal
  --signed-out          nobody was signed in while recording; refused if the recording shows traces of a login`;

/** Texts of a capture that holds no API answers, so none of its words can come from a signed-in session. */
function publicText(id: string): string {
  const capture = openCapture(path.join(captures, id));
  if (capture.manifest.endpoints.length > 0) throw new CaptureError(`${id} contains API answers and cannot serve as public text`);
  return capture.manifest.assets.filter((a) => /json$/.test(a.mimeType)).map((a) => capture.read(a).toString("utf8")).join("\n");
}

try {
  const { values, positionals } = parseArgs({
    // pnpm hands the separator through to the script.
    args: process.argv.slice(2).filter((a, i) => !(i === 0 && a === "--")),
    allowPositionals: true,
    options: { page: { type: "string" }, "public-text": { type: "string" }, "signed-out": { type: "boolean", default: false }, "static-host": { type: "string", multiple: true }, "api-host": { type: "string", multiple: true } },
  });
  const [raw, id] = positionals;
  if (!raw || !id || !values.page || !/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new CaptureError(usage);
  const page = new URL(values.page);
  const entries = decodeHar(readFileSync(path.resolve(process.env["INIT_CWD"] ?? ".", raw), "utf8"));
  const apiHosts = values["api-host"] ?? [apiHost];
  const result = sanitize(entries, {
    id, page: page.origin + page.pathname, apiHosts,
    staticHosts: values["static-host"] ?? staticHosts,
  });
  requirePage(result.manifest);
  const output = new Map([...result.files, [manifestName, Buffer.from(JSON.stringify(result.manifest))]]);
  const traces = values["signed-out"] ? loginTraces(entries, apiHosts) : [];
  if (traces.length > 0) throw new CaptureError(`Nothing was written, because this recording was not made signed out:\n  ${traces.join("\n  ")}`);
  const leaks = findLeaks(entries, output, apiHosts, {
    signedOut: values["signed-out"], names: ["ursprung"], ...(values["public-text"] ? { publicText: publicText(values["public-text"]) } : {}),
  });
  const blocking = leaks.filter((l) => l.severity === "blocking");
  console.log(`${result.files.size} files, ${result.manifest.endpoints.length} API shapes, ${result.manifest.excluded.length} entries left out`);
  const reasons = new Map<string, number>();
  for (const { reason } of result.manifest.excluded) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  if (reasons.size > 0) console.log(`  left out: ${[...reasons].map(([reason, count]) => `${count} ${reason}`).join(", ")}`);
  console.log(`Leak check: ${blocking.length} blocking, ${leaks.length - blocking.length} explained (constants in shared scripts, API names, public words, addresses of a signed-out page)`);
  // Outside shared scripts an explained hit deserves a look at the field it came from.
  for (const l of leaks) if (l.severity === "explained" && !isShared(l.file)) console.log(`  review: ${l.source} -> ${l.file}`);
  if (blocking.length > 0) {
    for (const l of blocking) console.error(`  ${l.source} -> ${l.file}`);
    throw new CaptureError("Nothing was written, because recorded values would have reached the output.");
  }
  writeCapture(path.join(captures, id), result.manifest, result.files);
  console.log(`Written to .private/captures/${id}`);
} catch (error) {
  console.error(error instanceof CaptureError ? error.message : error);
  process.exitCode = 1;
}
