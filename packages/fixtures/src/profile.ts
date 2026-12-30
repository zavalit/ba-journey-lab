import { signedInAs, type Person } from "./ba-session.ts";
import { cvRoutes, employment, type SubmittedEntry } from "./cv.ts";
import type { Fixture, FixtureSet, Route } from "./model.ts";
import { notices } from "./public.ts";

/** Invented. The identifier has the form the frontend expects, with a number that is visibly not real. */
const person: Person = { name: "Erika Beispiel", id: "000X000000" };
const rest = "https://rest.arbeitsagentur.de";
const stamp = "2026-01-01T09:00:00Z";
const meta = { anlagedatum: stamp, aenderungsdatum: stamp };
const office = "00000";
const at = (date: string): number => Date.parse(`${date}T00:00:00Z`);

const get = (path: string, body: unknown, queryKeys?: readonly string[]): Route => ({
  method: "GET", url: rest + path, answer: { status: 200, body }, ...(queryKeys ? { queryKeys } : {}),
});
const jsonApi = (type: string, attributes: object | undefined, extra: object = {}) => ({
  jsonapi: { version: "1.0" },
  data: { type, id: person.id, ...(attributes ? { attributes } : {}), meta: { ...meta, ...extra } },
  links: { self: "/" },
});

/** Invented. The frontend reads all kinds of benefit in this form, and shows one only while its period includes today, hence the long period. */
const approvedBenefit = {
  bewilligungsZeitraumVon: at("2026-07-01"), bewilligungsZeitraumBis: at("2036-06-30"), letztesZahlungsdatum: at("2026-12-01"), letzterZahlbetrag: 1000,
  leistungsDetails: [{ auszahlungsDatum: at("2026-12-01"), auszahlungsZeitraumVon: at("2026-11-01"), auszahlungsZeitraumBis: at("2026-11-30"), betrag: 1000 }],
};
const trainingBenefit = {
  name: "Berufsausbildungsbeihilfe", anzahlVorgaengeTotal: 1,
  // Both actions as the frontend itself defines them for this benefit.
  aktionen: [
    { buttonText: "Verlauf zur Berufsausbildungsbeihilfe", prioritaet: "TERTIAER", url: "https://web.arbeitsagentur.de/verlauf/verlauf-ui/pd/?filter=Berufsausbildungsbeihilfe" },
    { buttonText: "Übersicht zur Berufsausbildungsbeihilfe", prioritaet: "SEKUNDAER", url: "https://web.arbeitsagentur.de/leist/leist/pd/?la=BAB" },
  ],
  logo: { logoDienststellennummer: null, logotyp: "ARBEITSAGENTUR" },
  leistung: { leistungsTyp: "GELDLEISTUNG", leistungsart: "BAB", leistungsartAnzeigename: "Berufsausbildungsbeihilfe" },
  vorgaenge: [{
    aueVersion: 4, name: "Beispielantrag", vertrauensniveauBadgeAnzeige: null, vorgangsId: "local-fixture", vertretungsInformation: null,
    status: { aktionErwartetVon: "BA", name: "In Bearbeitung", ereignisZeitpunktUtc: stamp, kundenHinweis: null, kundenHinweisZahl: null },
  }],
};

/** Answers that do not depend on how much the profile contains. */
const constant = (): readonly Route[] => [
  get("/profil/profil-service/pd/v1/personalization", { sektionen: [] }),
  get("/kusos/kusos-public-service/pd/v5/person/einstelloptionen", { datenuebernahme: false, onlinekommunikation: true, videokommunikation: false, sms: false }),
  get("/vermittlung/vamio-jsonapi/pd/v1/person/{id}/zugeordneteDienststelle", jsonApi("Dienststelle", { nummer: office })),
  { method: "GET", url: `${rest}/bgdo/bgdo-public-api/pd/v3/bgdaten`, answer: { status: 404 } },
  ...notices(),
  get("/dos/dienststellen/pc/v2/orgeinheittyp", { content: { dstnr5: office, id: 0, orgEinheitTyp: "AGENTUR" }, _links: { lang: { href: "" }, kontaktdaten: { href: "" } } }),
  { method: "GET", url: `${rest}/set-prod/eaccess/pc/v1//session`, answer: { status: 201, body: { istAngemeldet: true, seteid: "local-fixture" } } },
  { method: "PUT", url: `${rest}/portal/feedback-service/pc/v1/kontakt/feedback/validation/config`, answer: { status: 200 } },
  get("/apok/kontakt-service/pd/v1/kontakt/dienststelle/{id}", {
    name: "Agentur für Arbeit Musterstadt", strasse: "Beispielweg", hausnummer: "1", plz: "00000", ort: "Musterstadt", postort: "Musterstadt", lpurl: "musterstadt",
  }),
  { method: "GET", url: `${rest}/portal/ota-service/pd/v1/upcoming/appointment`, answer: { status: 204 } },
  get("/meinberuf-prod/smartcoach-facade/pc/v1/api/context/dataconsent", { dataProtectionConsent: false }),
];

/** Answers that make a profile look empty or used. */
const varying = (used: boolean): readonly Route[] => {
  const n = (count: number) => (used ? count : 0);
  const step = (enabled: boolean) => ({ enabled });
  return [
    get("/kokos/kokos-ui-service/pd/v1/ordner", [{ id: "1", name: "erhalten", anzahlGesamt: n(3), anzahlUngelesen: n(1) }]),
    get("/vamJB/jobboerse/pd/v1/postfachnachrichten", { anzahlGesamt: n(4), anzahlUngelesen: n(2), name: "Posteingang", id: "eingang" }),
    get("/vermittlung/vamio-jsonapi/pd/v1/person/{id}", {
      ...jsonApi("Person", undefined, { version: 1 }),
      included: [
        { type: "Dienststelle", id: "1", attributes: { nummer: office }, meta },
        { type: "Vermittlungsmerkmale", id: "2", attributes: { istAVAngemeldet: used, istBBAngemeldet: false, istBBiEAngemeldet: false }, meta },
      ],
    }, ["fields[vermittlungsmerkmale]"]),
    get("/vermittlung/vamio-jsonapi/pd/v1/person/{id}", {
      ...jsonApi("Person", undefined, { version: 1 }),
      included: used
        ? [
            { type: "Mitarbeiter", id: "3", relationships: { stammdaten: { data: { type: "Mitarbeiterstammdaten", id: "4" } } }, meta: { ...meta, version: 1 } },
            { type: "Mitarbeiterstammdaten", id: "4", attributes: { externerAnzeigename: "Frau Muster" }, meta: { ...meta, version: 1 } },
          ]
        : [],
    }, ["fields[mitarbeiter]"]),
    get("/jobboerse/jobsuche-service/pd/v1/suchauftraege/teaser", []),
    get("/jobboerse/jobsuche-service/pd/v1/vormerkungen/teaser", []),
    get("/vermittlung/vras-service/pd/v1/as-stellenempfehlungen/uebersicht", { anzahlGesamt: n(2), anzahlUngelesene: n(1), einsprungslink: "https://web.arbeitsagentur.de/" }),
    get("/vermittlung/vras-service/pd/v1/as-vermittlungsvorschlaege/uebersicht", { anzahlGesamt: n(1), anzahlUngelesene: 0, einsprungslink: "https://web.arbeitsagentur.de/" }),
    get("/vermittlung/oalo-service/pd/v1/kundeninformation", {
      oasu: step(true), otvOasu: step(false), beratungsgespraech: step(false), oalo: step(true), otvOalo: step(false), algAntrag: step(true),
      lebenslauf: { enabled: true, data: { uebermittlungsDatum: used ? stamp : "" } },
      faehigkeiten: { enabled: true, data: { status: "", uebermittlungsDatum: used ? stamp : "" } },
      istAVgemeldet: used,
    }),
    get("/vermittlung/nks-service/pd/v1/kundeninformation", { persoenlicheDaten: step(true), lebenslauf: step(true), eignung: step(true), faehigkeiten: step(true), istAVgemeldet: used, istBBgemeldet: false }),
    { method: "POST", url: `${rest}/aue/api/pd/graphql`, answer: { status: 200, body: { data: { gruppenV2: { sindAlleGruppenVorhanden: true, gruppen: used ? [trainingBenefit] : [] } } }, contentType: "application/graphql-response+json" } },
    get("/leist/api/pd/v1/leistungen/privatPerson", { algLeistungs: [], babLeistungs: used ? [approvedBenefit] : [], failedCalls: [], insgLeistungs: [] }),
    get("/besch-schriftstueck-service/api/pd/v2/schriftstueckanzahlungelesen", { anzahlUngeleseneSchriftstuecke: n(1) }),
    get("/miso/miso-service/pd/v2/mitteilungen/anzahl", { gesamt: n(5), keineKenntnisnahme: n(2) }),
  ];
};

const profile = (name: string, condition: string, used: boolean, entries: readonly SubmittedEntry[]) => (): Fixture => ({
  name, condition, seed: (now) => signedInAs(person, now), routes: [...structuredClone([...constant(), ...varying(used)]), ...cvRoutes(person, entries)],
});

export const profileFixtures: FixtureSet = {
  "profile-empty": profile("profile-empty", "Fictional person without messages, benefits, registrations or CV entries", false, employment.empty),
  "profile-populated": profile("profile-populated", "Fictional jobseeker with messages, placement offers and four CV entries", true, employment.populated),
  "profile-long-content": profile("profile-long-content", "Like profile-populated, with twelve CV entries, some with very long names", true, employment.long),
  "profile-incomplete": profile("profile-incomplete", "Like profile-populated, with two CV entries that lack every optional value", true, employment.incomplete),
};
export { person as fictionalPerson };
