import type { ApiRequest, Route } from "./model.ts";

const rest = "https://rest.arbeitsagentur.de";
const stamp = "2026-01-01T09:00:00Z";
const meta = { anlagedatum: stamp, aenderungsdatum: stamp };

/** An entry the BA already has. `kind` is one of the names the CV application translates. */
export type SubmittedEntry = Readonly<{
  kind: "SCHULBILDUNG" | "BERUFSAUSBILDUNG_BETR_AUSSERBETR" | "STUDIUM" | "BERUFSPRAXIS" | "ELTERNZEIT";
  from: string;
  to: string;
  occupation?: string;
  organisation?: string;
  place?: string;
  country?: string;
  description?: string;
  /** `schulabschluss` for school, `hochschulabschlussart` for studies. */
  degree?: string;
  completed?: "JA" | "NEIN" | "LAUFEND";
}>;

const submitted = (entries: readonly SubmittedEntry[]): Route => {
  const occupations = [...new Set(entries.flatMap((e) => e.occupation ?? []))];
  const idOf = (occupation: string) => String(99_001 + occupations.indexOf(occupation));
  return {
    method: "GET", url: `${rest}/vermittlung/vamio-jsonapi/pd/v1/person/{id}/lebenslaufeintraege`,
    answer: { status: 200, body: {
      jsonapi: { version: "1.0" },
      data: entries.map((e, i) => ({
        type: "Lebenslaufeintrag", id: String(i + 1),
        attributes: {
          artDesEintrages: e.kind, artUndNameDerEinrichtung: e.organisation ?? null, ortEinrichtung: e.place ?? null, landEinrichtung: e.country ?? null,
          beschreibung: e.description ?? null, istAusbildungAbgeschlossen: e.completed ?? null, lebensabschnittZeitraum: { von: e.from, bis: e.to },
          schulabschluss: e.kind === "SCHULBILDUNG" ? (e.degree ?? null) : null, hochschulabschlussart: e.kind === "STUDIUM" ? (e.degree ?? null) : null,
          anerkennungBerufsabschluss: null, berufsbezeichnungAusEService: null,
        },
        relationships: { beruf: { data: e.occupation ? { type: "Beruf", id: idOf(e.occupation) } : null } }, meta,
      })),
      included: occupations.map((o) => ({ type: "Beruf", id: idOf(o), attributes: { nameNeutralKurz: o }, meta: { ...meta, version: 1 } })),
      links: { self: "/" },
    } },
  };
};

/**
 * Entries saved locally and not yet submitted. No answer to a save was recorded, because nothing was saved in the real
 * service. Addresses and fields are those the original code sends and reads back. The status codes are an assumption.
 */
function drafts(): readonly Route[] {
  const saved = new Map<string, Record<string, unknown>>();
  const address = `${rest}/vermittlung/oalo-service/pd/v1/lebenslaufeintraege`;
  const kinds: Readonly<Record<string, string>> = {
    schulbildung: "SCHULBILDUNG", studium: "STUDIUM", "berufsausbildung-betrieblich": "BERUFSAUSBILDUNG_BETRIEBLICH",
    "berufsausbildung-schulisch": "BERUFSAUSBILDUNG_SCHULISCH", berufspraxis: "BERUFSPRAXIS", sonstiges: "SONSTIGE",
  };
  let next = 1;
  const store = (request: ApiRequest, segment: number, id: () => string) => {
    const typ = kinds[request.url.pathname.split("/").at(segment)!];
    if (!typ || request.body === null) return undefined;
    const { hochschulabschlussart, schulabschluss, ...sent } = JSON.parse(request.body) as Record<string, unknown>;
    const key = id();
    saved.set(key, { ...sent, id: key, typ, abschlussart: hochschulabschlussart ?? schulabschluss, uebermittelt: false });
    return { status: 200 };
  };
  return [
    { method: "GET", url: address, answer: () => ({ status: 200, body: [...saved.values()] }) },
    { method: "POST", url: `${address}/{id}`, answer: (r) => store(r, -1, () => `local-${next++}`) },
    { method: "PATCH", url: `${address}/{id}/{id}`, answer: (r) => store(r, -2, () => r.url.pathname.split("/").at(-1)!) },
    { method: "DELETE", url: `${address}/{id}`, answer: (r) => (saved.delete(r.url.pathname.split("/").at(-1)!) ? { status: 200 } : undefined) },
  ];
}

/** Suggestions while typing an occupation or a place. Never recorded either. The fields are those the original code reads. */
const suggestions = (): readonly Route[] => {
  const catalogue = `${rest}/jobboerse/kataloge-service/ed`;
  const matching = <T>(all: readonly T[], text: (item: T) => string, typed: string | null) => all.filter((x) => text(x).toLowerCase().includes((typed ?? "").toLowerCase()));
  const occupations = ["Buchhalter/in", "Buchhändler/in", "Buchbinder/in", "Filialleiter/in", "Verkäufer/in"].map((bezeichnung, i) => ({ bezeichnung, berufId: 99_101 + i, istReglementiert: false }));
  const places = ["Beispielhausen", "Musterstadt"].map((name) => ({ name }));
  return [
    { method: "GET", url: `${catalogue}/v1/berufe/{id}`, answer: (r) => ({ status: 200, body: matching(occupations, (o) => o.bezeichnung, r.url.searchParams.get("suchbegriff")) }) },
    { method: "GET", url: `${catalogue}/v2/orte`, answer: (r) => ({ status: 200, body: matching(places, (p) => p.name, r.url.searchParams.get("suchwort")) }) },
  ];
};

/** The person record of the CV application. Numbers are visibly not real. */
const record = (id: string, [first, last]: readonly [string, string]): Route => ({
  method: "GET", url: `${rest}/kusos/kusos-public-service/pd/v5/person`,
  answer: { status: 200, body: {
    personendaten: {
      vorname: first, vornameKurz: first, nachname: last, nachnameKurz: last, familienstand: "", nationalitaet: "", geburtsdatum: "01011990", geburtsdatumStatus: "BEKANNT",
      geburtsort: "Musterstadt", geschlecht: "W", kundennummer: id, zugriffMitarbeiterErlaubt: false, kundenart: "", versicherungsnummer: "00000000X000", steuerid: "00000000000",
      alleinErziehend: "",
    },
    anschriften: [{ art: "", strasse: "Beispielweg", hausnummer: "1", plz: "00000", ort: "Musterstadt", anschriftenzusatz: "", land: "", gueltigab: "01012020" }],
    kommunikationswege: [{ veroeffentlichungsstatus: "", art: "", rangfolge: 1, adresse: "erika.beispiel@example.invalid" }],
    zahlungsverbindungen: [{ gueltigab: "01012020", iban: "DE00000000000000000000", bic: "XXXXXXXXXXX", art: "" }],
    dienststelle: { sgb2wohnortdstnr: "00000", sgb3wohnortdstnr: "00000" },
    einstelloptionen: { datenuebernahme: false, onlinekommunikation: true, videokommunikation: false, sms: false },
    aufenthaltsinformationen: { aufenthaltsstatus: "" },
    krankenkassenmitgliedschaft: { gueltigAb: "01012020", betriebsnummer: "00000000", name: "Beispielkasse", krankenkassenart: "" },
  } },
});

export const cvRoutes = (person: Readonly<{ id: string; name: string }>, entries: readonly SubmittedEntry[]): readonly Route[] => [
  structuredClone(record(person.id, person.name.split(" ") as [string, string])),
  structuredClone(submitted(entries)),
  { method: "POST", url: `${rest}/vermittlung/oalo-service/pd/v1/log/access`, answer: { status: 204 } },
  ...drafts(),
  ...suggestions(),
];

const populated: readonly SubmittedEntry[] = [
  { kind: "SCHULBILDUNG", from: "2006-08-01", to: "2012-07-31", organisation: "Realschule Musterstadt", place: "Musterstadt", country: "DEUTSCHLAND", degree: "MITTLERE_REIFE_MITTLERER_BILDUNGSABSCHLUSS" },
  { kind: "BERUFSAUSBILDUNG_BETR_AUSSERBETR", from: "2012-08-01", to: "2015-07-31", occupation: "Buchhändler/in", organisation: "Buchhandlung Beispiel", place: "Musterstadt", country: "DEUTSCHLAND", completed: "JA" },
  { kind: "BERUFSPRAXIS", from: "2015-09-01", to: "2021-12-31", occupation: "Buchhändler/in", organisation: "Buchhandlung Beispiel", place: "Musterstadt", country: "DEUTSCHLAND", description: "Beratung und Verkauf" },
  { kind: "BERUFSPRAXIS", from: "2022-02-01", to: "2026-10-31", occupation: "Filialleiter/in", organisation: "Muster Medien GmbH", place: "Beispielhausen", country: "DEUTSCHLAND" },
];
const long = (text: string, length: number) => text.repeat(Math.ceil(length / text.length)).slice(0, length).trim();

export const employment = {
  empty: [],
  populated,
  /** Names at the length the editor allows, and more entries than fit on one screen. */
  long: [
    ...populated,
    { kind: "BERUFSPRAXIS", from: "2024-01-01", to: "2025-12-31", occupation: "Fachangestellte/r für Medien- und Informationsdienste der Fachrichtung Bibliothek", organisation: long("Zweckverband für regionale Medienversorgung und Leseförderung Musterstadt-Beispielhausen ", 180), place: "Beispielhausen an der Musterach", country: "DEUTSCHLAND", description: long("Aufbau, Pflege und Vermittlung eines umfangreichen Medienbestands für alle Altersgruppen. ", 500) },
    { kind: "BERUFSPRAXIS", from: "2023-01-01", to: "2023-12-31", occupation: "Donaudampfschifffahrtsgesellschaftskapitänsanwärterbetreuer/in", organisation: "Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft", place: "Musterstadt", country: "DEUTSCHLAND" },
    ...Array.from({ length: 6 }, (_, i): SubmittedEntry => ({ kind: "BERUFSPRAXIS", from: `${2016 + i}-01-01`, to: `${2016 + i}-06-30`, occupation: "Verkäufer/in", organisation: `Saisonbetrieb Beispiel ${i + 1}`, place: "Musterstadt", country: "DEUTSCHLAND" })),
  ],
  /** Every optional value is empty. */
  incomplete: [
    { kind: "SCHULBILDUNG", from: "2006-08-01", to: "2012-07-31" },
    { kind: "BERUFSPRAXIS", from: "2022-02-01", to: "2026-10-31" },
  ],
} satisfies Record<string, readonly SubmittedEntry[]>;
