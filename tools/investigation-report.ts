import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Checks the private findings against the records they refer to and writes the German report next to them.
 * This file knows the shape of a finding and nothing about any particular one.
 */
type EvidenceStatus = "source-confirmed" | "local-reproduced" | "fixture-dependent" | "environment-gap" | "inconclusive" | "no-issue-observed";
type Occurrence = Readonly<{
  journey: "P01" | "A01"; state: string; captureId: string; revision: string; fixture: string; browser: string; viewport: string; inputMethod: string;
  steps: readonly string[]; artifactIds: readonly string[]; repeats: string; limitation?: string; sourceReference?: string;
}>;
type Finding = Readonly<{
  id: string; title: string; group: keyof typeof groups; task: string; expected: string; observed: string; userImpact: string;
  /** "none" belongs to entries that describe no problem. */
  severity: keyof typeof severities; evidenceStatus: EvidenceStatus; criteriaForReview: readonly string[]; manualReviewPending: boolean;
  occurrences: readonly Occurrence[]; nextVerification: string; remediationIdea?: string;
  /** Where the behaviour probably comes from, as far as reading the code shows. Every quote has to be found in the named captured file. Needed for every entry that may be a problem. */
  origin?: Readonly<{ kind: keyof typeof origins; explanation: string; code: readonly Readonly<{ capture: string; file: string; quote: string }>[] }>;
  /** Shown in the report itself, so each one needs a text alternative. */
  pictures?: readonly Readonly<{ file: string; alt: string; caption: string }>[];
}>;
/** What the picture script saw and compared. It writes a picture only if every value drawn into it equals the recorded one in both runs. */
type Shot = Readonly<{ sha256: string; takenAt: string; marks: readonly string[]; checks: readonly Readonly<{ record: string; what: string; value: string }>[] }>;
/** `first` puts a few groups of findings at the top. It changes nothing about the entries themselves. */
type First = Readonly<{ heading: string; intro: string; groups: readonly Readonly<{ title: string; reason: string; findings: readonly string[] }>[] }>;
type About = Readonly<{ title: string; summary: readonly string[]; first?: First; questions: readonly string[]; method: readonly string[]; limits: readonly string[]; references: readonly Readonly<{ label: string; url: string }>[] }>;

const groups = { "focus-keyboard": "Fokus und Tastatur", semantics: "Semantik", "forms-recovery": "Formular und Korrektur", "visual-presentation": "Darstellung", "information-navigation": "Information und Navigation" };
const severities = { blocker: "blockierend", major: "schwer", moderate: "mittel", minor: "gering", unknown: "offen", none: "keine" };
const origins = { "shipped-code": "Erklärung im Original-Code", "assumed-data": "Original-Anzeige, angenommene Serverantwort", unsettled: "nicht geklärt" };
/** In the order of the report. */
const sections: Readonly<Record<EvidenceStatus, Readonly<{ heading: string; label: string; note: string; short?: true }>>> = {
  "source-confirmed": { heading: "An der echten Seite bestätigt", label: "an der echten Seite bestätigt", note: "Genau das wurde auf der echten Seite gesehen oder steht in ihrem HTML. Was wann geprüft wurde, steht beim Eintrag unter „Belege und Bedingungen“. Alles Weitere in der Beschreibung stammt aus der lokalen Untersuchung." },
  "local-reproduced": { heading: "Lokal reproduziert, Prüfung an der echten Seite offen", label: "lokal reproduziert", note: "Beobachtet mit dem aufgezeichneten Original-Frontend und fiktiven Daten, jeweils in zwei Durchläufen ab Neustart. Die Bestätigung an der echten Seite steht aus." },
  "fixture-dependent": { heading: "Abhängig von nachgebildeten Antworten", label: "abhängig von nachgebildeten Antworten", note: "Die Anzeige stammt aus dem Original-Frontend, die Antwort des Servers ist angenommen. Eine Aussage über den Echtbetrieb ist erst nach einer Prüfung in einer Testumgebung der BA möglich." },
  inconclusive: { heading: "Nicht eindeutig", label: "nicht eindeutig", note: "Die Beobachtung oder der Maßstab reicht für eine Einordnung nicht aus." },
  "no-issue-observed": { heading: "Ohne Befund", label: "kein Problem beobachtet", note: "Hier trat im untersuchten Umfang das erwartete Verhalten ein.", short: true },
  "environment-gap": { heading: "Bekannte Lücken des Aufbaus, keine Befunde", label: "Lücke des Aufbaus", note: "Diese Effekte entstehen durch die lokale Umgebung. Sie sagen nichts über die Seiten der BA aus.", short: true },
};

const directory = path.join(fileURLToPath(new URL("../", import.meta.url)), ".private/reports/spike-1");
const read = (name: string): unknown => {
  const file = path.join(directory, name);
  if (!existsSync(file)) { console.error(`${name} is missing in .private/reports/spike-1`); process.exit(1); }
  return JSON.parse(readFileSync(file, "utf8"));
};
const run = read("run.json") as Readonly<{ startedAt: string; status: string; probes?: Readonly<{ passed: number; failed: number; flaky: number; skipped: number }> | null; records?: Readonly<Record<string, readonly (string | null)[]>>; filter: readonly string[]; revision: string; system: string; node: string; playwright: string; axe: string; captures: readonly Readonly<{ captures: readonly string[]; capturedOn: string | null }>[] }>;
const repeatability = read("repeatability.json") as Readonly<{ records: number; identical: number; varying: readonly string[] }>;
const shots = (existsSync(path.join(directory, "pictures.json")) ? read("pictures.json") : { investigation: null, pictures: {} }) as Readonly<{ investigation: string | null; pictures: Readonly<Record<string, Shot>> }>;
const digest = (file: string) => createHash("sha256").update(readFileSync(path.join(directory, file))).digest("hex");
const { about, findings } = read("findings.json") as Readonly<{ about: About; findings: readonly Finding[] }>;

/** Contents of every captured file with this name. */
const captured = (capture: string, file: string): string[] => {
  const base = path.join(directory, "../../captures", capture);
  if (!existsSync(path.join(base, "manifest.json"))) return [];
  const { assets } = JSON.parse(readFileSync(path.join(base, "manifest.json"), "utf8")) as { assets: readonly { url: string; path: string }[] };
  return assets.filter((a) => a.url.endsWith(file)).map((a) => readFileSync(path.join(base, a.path), "utf8"));
};

/** Where a reader can look at the real page. The address comes from the recording, without anything after the path. */
const livePage = (capture: string): string => {
  const { source } = JSON.parse(readFileSync(path.join(directory, "../../captures", capture, "manifest.json"), "utf8")) as { source: { page: string } };
  const { origin, pathname } = new URL(source.page);
  return origin + pathname;
};

// Validation. A finding without a record from both runs is a claim, and claims do not go into the report.
const problems: string[] = [];
const ids = new Set(findings.map((f) => f.id));
if (ids.size !== findings.length) problems.push("An id is used twice");
if (run.filter.length > 0) problems.push("The records come from a filtered run. Run pnpm investigate without a filter first");
if (run.status !== "complete") problems.push(`The last run is marked as ${run.status}. Run pnpm investigate until it completes`);
for (const [name, digests] of Object.entries(run.records ?? {})) for (const [i, d] of digests.entries()) {
  const file = `observations/${i}/${name}`;
  if (d === null || !existsSync(path.join(directory, file)) || digest(file) !== d) problems.push(`${file} is not the record the last run left`);
}
const pictured = new Set(findings.flatMap((f) => (f.pictures ?? []).map((p) => p.file)));
if (pictured.size > 0 && shots.investigation !== run.startedAt) problems.push("The pictures were compared with another run. Take them again");
const captures = new Set(run.captures.flatMap((c) => c.captures));
const text = (v: unknown) => typeof v === "string" && v.trim() !== "";
const list = (v: unknown) => Array.isArray(v) && v.every(text);
for (const key of ["summary", "questions", "method", "limits"] as const) if (!list(about[key])) problems.push(`about.${key} must be a list of texts`);
if (about.first) {
  if (!text(about.first.heading) || !text(about.first.intro)) problems.push("about.first needs a heading and an introduction");
  for (const g of about.first.groups) {
    if (!text(g.title) || !text(g.reason) || g.findings.length === 0) problems.push(`about.first: "${g.title}" is incomplete`);
    for (const id of g.findings) if (!findings.some((f) => f.id === id && f.severity !== "none")) problems.push(`about.first: ${id} is not an entry that may be a problem`);
  }
}
for (const f of findings) {
  const wrong = (what: string) => problems.push(`${f.id}: ${what}`);
  if (!/^(P01|A01)-[A-Z]+-\d{3}$/.test(f.id)) wrong("unexpected id");
  for (const key of ["title", "task", "expected", "observed", "userImpact", "nextVerification"] as const) if (!text(f[key])) wrong(`${key} is empty`);
  if (!Object.hasOwn(groups, f.group)) wrong(`unknown group ${f.group}`);
  if (!Object.hasOwn(severities, f.severity)) wrong(`unknown severity ${f.severity}`);
  if (!Object.hasOwn(sections, f.evidenceStatus)) { wrong(`unknown evidence status ${f.evidenceStatus}`); continue; }
  if (!list(f.criteriaForReview)) wrong("criteriaForReview must be a list of texts");
  if (typeof f.manualReviewPending !== "boolean") wrong("manualReviewPending must be true or false");
  const harmless = f.evidenceStatus === "no-issue-observed" || f.evidenceStatus === "environment-gap";
  if (harmless !== (f.severity === "none")) wrong("severity none belongs to entries without a problem, and only to them");
  if (f.occurrences.length === 0 && f.evidenceStatus !== "environment-gap") wrong("no occurrence");
  if (f.evidenceStatus === "source-confirmed" && !f.occurrences.some((o) => text(o.sourceReference))) wrong("source-confirmed without a source reference");
  if (!harmless) {
    if (!f.origin || !Object.hasOwn(origins, f.origin.kind) || !text(f.origin.explanation)) wrong("origin is missing or incomplete");
    else if (f.origin.kind === "shipped-code" && f.origin.code.length === 0) wrong("shipped-code without a quote");
  }
  for (const { capture, file, quote } of f.origin?.code ?? []) if (!captured(capture, file).some((t) => t.includes(quote))) wrong(`quote not found in ${capture}, ${file}: ${quote.slice(0, 60)}`);
  for (const p of f.pictures ?? []) {
    if (!text(p.alt) || !text(p.caption)) wrong(`picture ${p.file} needs a text alternative and a caption`);
    if (!existsSync(path.join(directory, p.file))) { wrong(`picture ${p.file} does not exist`); continue; }
    const shot = shots.pictures[p.file];
    if (!shot || shot.checks.length === 0) { wrong(`picture ${p.file} was never compared with a record`); continue; }
    if (shot.sha256 !== digest(p.file)) wrong(`picture ${p.file} is not the one that was compared`);
    if (shot.marks.some((m) => /undefined|null|NaN|\[object/.test(m))) wrong(`picture ${p.file} shows a value that was not read`);
    if (!shot.checks.some((c) => f.occurrences.some((o) => o.artifactIds.includes(c.record)))) wrong(`picture ${p.file} was compared with records this finding does not name`);
  }
  for (const [i, o] of f.occurrences.entries()) {
    const at = (what: string) => wrong(`occurrence ${i + 1}: ${what}`);
    for (const key of ["state", "fixture", "browser", "viewport", "inputMethod", "repeats"] as const) if (!text(o[key])) at(`${key} is empty`);
    if (o.journey !== "P01" && o.journey !== "A01") at(`unknown journey ${o.journey}`);
    if (!captures.has(o.captureId)) at(`capture ${o.captureId} was not part of the run`);
    if (o.revision !== run.revision) at("revision differs from the run");
    if (!list(o.steps) || o.steps.length === 0) at("no steps");
    if (!list(o.artifactIds) || o.artifactIds.length === 0) at("no artifact");
    for (const a of o.artifactIds) {
      if (a.endsWith(".png")) { at(`${a} belongs into pictures, where the report shows it`); continue; }
      for (const n of [`observations/0/${a}.json`, `observations/1/${a}.json`]) if (!existsSync(path.join(directory, n))) at(`${n} does not exist`);
      if (repeatability.varying.includes(`${a}.json`) && !text(o.limitation)) at(`${a} differed between the two runs, which needs a limitation`);
    }
  }
  for (const [mentioned] of JSON.stringify(f).matchAll(/\b(?:P01|A01)-[A-Z]+-\d{3}\b/g)) if (!ids.has(mentioned)) wrong(`refers to ${mentioned}, which does not exist`);
}
if (problems.length > 0) {
  for (const p of problems) console.error(p);
  console.error(`${problems.length} problems. No report was written.`);
  process.exit(1);
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Escapes, then turns the id of another finding into a link. */
const prose = (s: string, own = "") => escape(s).replace(/\b(?:P01|A01)-[A-Z]+-\d{3}\b/g, (id) => (id === own || !ids.has(id) ? id : `<a href="#${id}">${id}</a>`));
const items = (all: readonly string[], tag: "ul" | "ol" = "ul", own = "") => `<${tag}>${all.map((x) => `<li>${prose(x, own)}</li>`).join("")}</${tag}>`;
const rows = (all: readonly (readonly [string, string])[]) => `<dl>${all.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`;

const rank = Object.keys(severities);
const of = (status: EvidenceStatus) => findings.filter((f) => f.evidenceStatus === status).sort((a, b) => rank.indexOf(a.severity) - rank.indexOf(b.severity));

const evidence = (f: Finding) => f.occurrences.length === 0 ? "" : `<details><summary>Belege und Bedingungen<span class="sr"> zu ${f.id}</span></summary>${f.occurrences.map((o, i) => `
  <h4>${f.occurrences.length > 1 ? `Vorkommen ${i + 1}: ` : ""}${prose(o.state, f.id)}</h4>
  ${i > 0 ? `<p>Schritte:</p>${items(o.steps, "ol", f.id)}` : ""}
  ${rows([["Aufzeichnung", escape(o.captureId)], ["Testdaten", escape(o.fixture)], ["Browser", escape(o.browser)], ["Ansicht", escape(o.viewport)], ["Eingabe", escape(o.inputMethod)], ["Wiederholung", escape(o.repeats)],
    ...(o.sourceReference ? [["Echte Seite", prose(o.sourceReference, f.id)] as const] : []), ...(o.limitation ? [["Einschränkung", prose(o.limitation, f.id)] as const] : []),
    ["Protokolle", o.artifactIds.map((a) => `<code>${escape(a)}</code>`).join(", ")]])}`).join("")}</details>`;

/** Pictures are part of the file, so that the report stays one file. Width and height keep the page from jumping. */
const figures = (f: Finding) => (f.pictures ?? []).map((p) => {
  const data = readFileSync(path.join(directory, p.file));
  return `<figure><img src="data:image/png;base64,${data.toString("base64")}" width="${data.readUInt32BE(16)}" height="${data.readUInt32BE(20)}" alt="${escape(p.alt)}"><figcaption>${prose(p.caption, f.id)}<br>Abgeglichen mit Protokoll ${[...new Set(shots.pictures[p.file]!.checks.map((c) => c.record))].map((r) => `<code>${escape(r)}</code>`).join(", ")}</figcaption></figure>`;
}).join("");
const origin = (f: Finding) => !f.origin ? "" : `<h4>Woher kommt das?</h4><p><strong>${origins[f.origin.kind]}.</strong> ${prose(f.origin.explanation, f.id)}</p>${f.origin.code.length ? `<details><summary>Stelle im aufgezeichneten Code<span class="sr"> zu ${f.id}</span></summary>${f.origin.code.map((c) => `<p>${escape(c.file)}</p><pre tabindex="0"><code>${escape(c.quote)}</code></pre>`).join("")}</details>` : ""}`;

const live = (f: Finding) => [...new Map(f.occurrences.map((o) => [livePage(o.captureId), o.journey]))].map(([url, journey]) => `<a href="${escape(url)}">${escape(url)}</a>${journey === "A01" ? " (nur mit Anmeldung)" : ""}`).join("<br>");

const card = (f: Finding) => `
<article id="${f.id}" aria-labelledby="t-${f.id}">
  <h3 id="t-${f.id}"><span class="id">${f.id}</span> ${escape(f.title)}</h3>
  <p class="meta">Schwere: <strong>${severities[f.severity]}</strong> · Beleg: <strong>${sections[f.evidenceStatus].label}</strong> · ${groups[f.group]}</p>
  ${rows([["Aufgabe", prose(f.task, f.id)], ["Beobachtet", prose(f.observed, f.id)], ["Erwartet", prose(f.expected, f.id)], ["Folge", prose(f.userImpact, f.id)]])}
  ${figures(f)}
  ${origin(f)}
  <h4>Kürzester Weg zum Nachstellen</h4>${items(f.occurrences[0]!.steps, "ol", f.id)}
  ${rows([["Zu prüfen gegen", f.criteriaForReview.length ? f.criteriaForReview.map((c) => prose(c, f.id)).join("; ") : "kein Kriterium, Frage der Gebrauchstauglichkeit"], ["Nächste Prüfung", prose(f.nextVerification, f.id)], ["Echte Seite öffnen", live(f)], ...(f.remediationIdea ? [["Vorschlag", prose(f.remediationIdea, f.id)] as const] : [])])}
  ${f.manualReviewPending ? "<p class=\"meta\">Die fachliche Prüfung von Hand steht noch aus.</p>" : ""}
  ${evidence(f)}
</article>`;
const line = (f: Finding) => `
<article id="${f.id}" aria-labelledby="t-${f.id}" class="short">
  <h3 id="t-${f.id}"><span class="id">${f.id}</span> ${escape(f.title)}</h3>
  <p>${prose(f.observed, f.id)}</p>
  ${figures(f)}
  ${evidence(f)}
</article>`;

const first = !about.first ? "" : `<h3>${escape(about.first.heading)}</h3><p>${prose(about.first.intro)}</p><ol>${about.first.groups.map((g) => `<li><strong>${escape(g.title)}</strong><br>${prose(g.reason)}<br>${g.findings.length > 1 ? "Befunde" : "Befund"}: ${g.findings.map((id) => prose(id)).join(", ")}</li>`).join("")}</ol>`;

const order = Object.keys(sections) as EvidenceStatus[];
const present = order.filter((s) => of(s).length > 0);
const leading = order.filter((s) => !sections[s].short).flatMap(of);
const day = new Intl.DateTimeFormat("de-DE", { dateStyle: "long", timeZone: "Europe/Berlin" }).format(new Date(run.startedAt));

const html = `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(about.title)}</title>
<style>
:root { color-scheme: light dark; --line: light-dark(#c5c9d0, #4a505a); --soft: light-dark(#f4f5f7, #22262c); --quiet: light-dark(#4b5360, #b4bbc6); --link: light-dark(#0b4fa8, #8fc0ff); }
* { box-sizing: border-box; }
body { margin: 0; font: 1rem/1.55 system-ui, sans-serif; color: light-dark(#14181f, #eceff3); background: light-dark(#fff, #16191d); overflow-wrap: break-word; }
header, main, footer { max-width: 52rem; margin: 0 auto; padding: 0 1.25rem; }
header { padding-top: 2rem; } footer { padding-bottom: 3rem; color: var(--quiet); }
h1 { font-size: 1.8rem; line-height: 1.25; margin: 0 0 .5rem; } h2 { font-size: 1.4rem; line-height: 1.3; margin: 3rem 0 .5rem; } h3 { font-size: 1.12rem; line-height: 1.35; margin: 0 0 .25rem; } h4 { font-size: 1rem; margin: 1rem 0 .25rem; }
a { color: var(--link); } :focus-visible { outline: 3px solid var(--link); outline-offset: 2px; }
.skip { position: absolute; left: -999rem; } .skip:focus { left: 1rem; top: 1rem; padding: .5rem 1rem; background: light-dark(#fff, #16191d); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.meta { color: var(--quiet); margin: 0 0 .75rem; } .id { font-variant-numeric: tabular-nums; color: var(--quiet); font-weight: 600; white-space: nowrap; }
article { border-top: 1px solid var(--line); padding: 1.5rem 0; } article.short { padding: 1rem 0; } article.short p { margin: .25rem 0 .5rem; }
dl { margin: .5rem 0; } dl > div { margin: .5rem 0; } dt { font-weight: 600; } dd { margin: 0; }
@media (min-width: 40rem) { dl > div { display: grid; grid-template-columns: 9.5rem 1fr; gap: 1rem; } }
ol, ul { padding-left: 1.4rem; margin: .25rem 0 .75rem; } li { margin: .25rem 0; }
details { margin-top: .75rem; } summary { cursor: pointer; color: var(--link); padding: .25rem 0; } details[open] { background: var(--soft); padding: .25rem 1rem 1rem; }
code { font-size: .88em; overflow-wrap: anywhere; } pre { white-space: pre-wrap; margin: .25rem 0 1rem; }
figure { margin: 1.25rem 0; } img { max-width: 100%; height: auto; border: 1px solid var(--line); } figcaption { color: var(--quiet); }
.narrow { display: none; }
table { border-collapse: collapse; width: 100%; margin: 1rem 0; } caption { text-align: left; font-weight: 600; padding-bottom: .5rem; } th, td { text-align: left; vertical-align: top; padding: .5rem .75rem .5rem 0; border-bottom: 1px solid var(--line); }
@media (max-width: 40rem) { table, tbody, tr, td, th[scope=row] { display: block; } thead { position: absolute; clip-path: inset(50%); } tr { border-bottom: 1px solid var(--line); padding: .5rem 0; } th, td { border: 0; padding: .1rem 0; } .narrow { display: inline; } }
@media print { nav, .skip { display: none; } article { break-inside: avoid-page; } }
</style>
</head>
<body>
<a class="skip" href="#inhalt">Zum Inhalt springen</a>
<header>
  <h1>${escape(about.title)}</h1>
  <p class="meta">Untersuchung vom ${day}. Entwurf, nicht veröffentlicht. Keine Zertifizierung und keine Aussage zur Konformität.</p>
</header>
<main id="inhalt" tabindex="-1">
<section aria-labelledby="kurz"><h2 id="kurz">Kurzfassung</h2>
${about.summary.slice(0, 1).map((p) => `<p>${prose(p)}</p>`).join("")}
${first}
${first ? "<h3>Einordnung</h3>" : ""}${about.summary.slice(1).map((p) => `<p>${prose(p)}</p>`).join("\n")}
<table role="table"><caption>Alle Punkte mit möglichem Handlungsbedarf</caption><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Befund</th><th scope="col" role="columnheader">Schwere</th><th scope="col" role="columnheader">Beleg</th><th scope="col" role="columnheader">Herkunft</th></tr></thead>
<tbody role="rowgroup">${leading.map((f) => `<tr role="row"><th scope="row" role="rowheader"><a href="#${f.id}">${f.id}</a> ${escape(f.title)}</th><td role="cell"><span class="narrow">Schwere: </span>${severities[f.severity]}</td><td role="cell"><span class="narrow">Beleg: </span>${sections[f.evidenceStatus].label}</td><td role="cell"><span class="narrow">Herkunft: </span>${origins[f.origin!.kind]}</td></tr>`).join("")}</tbody></table>
${about.questions.length ? `<h3>Fragen an das UAC</h3>${items(about.questions)}` : ""}
</section>
<nav aria-labelledby="toc"><h2 id="toc">Inhalt</h2><ul>${present.map((s) => `<li><a href="#s-${s}">${sections[s].heading}</a> (${of(s).length})</li>`).join("")}<li><a href="#methode">Vorgehen und Grenzen</a></li><li><a href="#quellen">Quellen</a></li></ul></nav>
${present.map((s) => `<section aria-labelledby="s-${s}"><h2 id="s-${s}">${sections[s].heading}</h2><p>${sections[s].note}</p>${of(s).map(sections[s].short ? line : card).join("")}</section>`).join("\n")}
<section aria-labelledby="methode"><h2 id="methode">Vorgehen und Grenzen</h2>${items(about.method)}<h3>Grenzen</h3>${items(about.limits)}
<h3>Technischer Stand</h3>${rows([["Aufzeichnungen", escape([...captures].join(", "))], ["Aufgezeichnet am", escape([...new Set(run.captures.map((c) => c.capturedOn ?? "unbekannt"))].join(", "))], ["Revision", `<code>${escape(run.revision)}</code>`], ["Werkzeuge", escape(`Playwright ${run.playwright}, axe-core ${run.axe}, Node ${run.node}, ${run.system}`)], ["Durchlauf", escape(`${new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" }).format(new Date(run.startedAt))} Uhr: ${run.probes!.passed} Prüfungen ausgeführt, ${run.probes!.failed} fehlgeschlagen, ${run.probes!.skipped} übersprungen`)], ["Wiederholbarkeit", `${repeatability.identical} von ${repeatability.records} Protokollen in beiden Durchläufen gleich`]])}
</section>
<section aria-labelledby="quellen"><h2 id="quellen">Quellen</h2><ul>${about.references.map((r) => `<li><a href="${escape(r.url)}">${escape(r.label)}</a></li>`).join("")}</ul></section>
</main>
<footer><p>Unabhängige Untersuchung, nicht im Auftrag der Bundesagentur für Arbeit. Alle gezeigten Personendaten sind erfunden.</p></footer>
</body>
</html>
`;
writeFileSync(path.join(directory, "bericht.html"), html);
console.log(`${findings.length} entries checked: ${present.map((s) => `${of(s).length} ${s}`).join(", ")}. Report: .private/reports/spike-1/bericht.html`);
