import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Manifest } from "@ba-lab/capture";

const root = fileURLToPath(new URL("../", import.meta.url));
const problems: string[] = [];
const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).split("\0").filter(Boolean);
/** Everything git would accept, whether it is committed already or not. */
const files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").filter((f) => existsSync(path.join(root, f)));

// Private material stays private, by location, by type and by content.
const isPrivate = (f: string) => f.startsWith(".private/") || /\.(har|webarchive|mhtml)$/.test(f);
for (const f of files) if (isPrivate(f)) problems.push(`${f}: private material is visible to git`);
const original = new Set<string>();
for (const kind of [".private/captures", ".private/recordings"].map((d) => path.join(root, d)))
  for (const id of existsSync(kind) ? readdirSync(kind) : []) {
    const manifest = path.join(kind, id, "manifest.json");
    if (existsSync(manifest)) for (const a of (JSON.parse(readFileSync(manifest, "utf8")) as Manifest).assets) if (a.bytes > 64) original.add(a.sha256);
  }
for (const f of files) if (original.has(createHash("sha256").update(readFileSync(path.join(root, f))).digest("hex"))) problems.push(`${f}: is a copy of a captured original`);
// A file that was committed once stays readable in the history, even after it was deleted.
for (const f of new Set(git("log", "--all", "--format=", "--name-only", "-z").map((n) => n.trim()))) if (isPrivate(f)) problems.push(`${f}: private material is in the git history`);

// Capture handling and fixtures know nothing about browsers or apps, and packages never depend on apps.
const allowed: Record<string, readonly string[]> = {
  capture: [], fixtures: ["@ba-lab/capture"], "local-runtime": ["@ba-lab/capture", "@ba-lab/fixtures", "playwright-core"],
  recorder: ["@ba-lab/capture"], replica: ["@ba-lab/capture", "@ba-lab/fixtures", "@ba-lab/local-runtime", "@ba-lab/recorder", "playwright-core"],
};
// The recorder is for any website, so nothing it is made of may know a particular one.
for (const f of files.filter((x) => /^(packages\/(capture|recorder|replica)|tests\/recorder)\//.test(x)))
  if (/arbeitsagentur|ursprung|\bBA\b/i.test(readFileSync(path.join(root, f), "utf8").replaceAll("ba-lab", ""))) problems.push(`${f}: knows a particular website`);
for (const [name, dependencies] of Object.entries(allowed)) {
  const own = `packages/${name}/`;
  for (const f of files.filter((x) => x.startsWith(`${own}src/`) && x.endsWith(".ts")))
    for (const m of readFileSync(path.join(root, f), "utf8").matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)) {
      const target = m[1]!;
      const inside = target.startsWith(".") && path.posix.join(path.posix.dirname(f), target).startsWith(own);
      if (!inside && !target.startsWith("node:") && !dependencies.includes(target)) problems.push(`${f}: may not import ${target}`);
    }
}

// Exact versions, and one lockfile that matches them.
if (!existsSync(path.join(root, "pnpm-lock.yaml"))) problems.push("pnpm-lock.yaml is missing");
for (const f of files.filter((x) => path.basename(x) === "package.json")) {
  const manifest = JSON.parse(readFileSync(path.join(root, f), "utf8")) as Record<string, Record<string, string> | undefined>;
  for (const [name, version] of Object.entries({ ...manifest["dependencies"], ...manifest["devDependencies"] }))
    if (version !== "workspace:*" && !/^\d+\.\d+\.\d+$/.test(version)) problems.push(`${f}: ${name} is not pinned (${version})`);
}

for (const p of problems) console.error(p);
console.log(problems.length ? `${problems.length} workspace contracts broken` : `Workspace contracts hold for ${files.length} files`);
process.exitCode = problems.length ? 1 : 0;
