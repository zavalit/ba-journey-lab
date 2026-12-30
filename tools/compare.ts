import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { signedInExperience } from "@ba-lab/signed-in-experience";
import { captureOf } from "@ba-lab/local-runtime";
import { insideIsolation, runIsolated } from "@ba-lab/local-runtime";
import { compareOutlines, outlineOfMarkup, outlineOfPage, publicTextOnly, type OutlineItem } from "@ba-lab/local-runtime";
import { openSession, settled } from "@ba-lab/local-runtime";

// Compares the local A01 page with markup copied from the real page. The markup is parsed, never executed.
const args = process.argv.slice(2).filter((a) => a !== "--");
if (!args[0]) {
  console.error("Usage: pnpm compare:reference -- <copied-page.html> [fixture]");
  process.exitCode = 1;
} else if (!insideIsolation()) process.exitCode = await runIsolated(fileURLToPath(import.meta.url), args);
else {
  const x = signedInExperience;
  const capture = captureOf(x);
  const fixture = x.fixtures[args[1] ?? x.defaultFixture]!();
  const session = await openSession(x, capture, fixture, { headless: true });
  await settled(session);
  const code = capture.manifest.assets.filter((a) => /javascript|html|json/.test(a.mimeType)).map((a) => capture.read(a).toString("utf8")).join("\n");
  const markup = readFileSync(path.resolve(process.env["INIT_CWD"] ?? ".", args[0]), "utf8");
  const [reference, local] = [await outlineOfMarkup(session.page, markup), await outlineOfPage(session.page)].map((o) => publicTextOnly(o, code)) as [OutlineItem[], OutlineItem[]];
  await session.close();
  const shell = (i: OutlineItem) => /^(bahf-|miso-glocke|profile-menu|authn?-level|session-|fehlerbericht)/.test(i.within) || /^(bahf-|miso-glocke|session-)/.test(i.tag);
  const result = {
    content: compareOutlines(reference.filter((i) => !shell(i)), local.filter((i) => !shell(i))),
    headerAndFooter: compareOutlines(reference.filter(shell), local.filter(shell)),
  };
  const reports = fileURLToPath(new URL("../.private/reports/", import.meta.url));
  mkdirSync(reports, { recursive: true });
  writeFileSync(path.join(reports, `a01-structure-${fixture.name}.json`), JSON.stringify(result, null, 2) + "\n");
  for (const [part, r] of Object.entries(result)) {
    console.log(`${part}: ${r.same} items on both, ${r.onlyReference.length} kinds only on the real page, ${r.onlyLocal.length} only on the local page, ${r.order} order`);
    if (part === "content") for (const [side, lines] of [["real", r.onlyReference], ["local", r.onlyLocal]] as const) for (const l of lines) console.log(`  ${side} only: ${l}`);
  }
}
