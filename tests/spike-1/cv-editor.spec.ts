import { settled } from "@ba-lab/local-runtime";
import { signedInExperience } from "@ba-lab/signed-in-experience";
import { expect, test } from "@playwright/test";
import { record } from "../smoke/observations.ts";
import { declineCookies } from "../smoke/support.ts";
import { cvPage, dialogs, fade, messages, missing, openCv, openEditor, values } from "./cv.ts";
import { begin, brief, Hand, listen, picture, precondition, type Stop } from "./probe.ts";

test.skip(missing, "missing-input: no reviewed capture of the CV page on this machine");

const at = (id: string) => (s: Stop) => s.element.endsWith(`#Berufspraxis-${id}`);
const field = { occupation: at("beruf-input"), employer: at("nameDerEinrichtung-input"), place: at("ort-input"), fromMonth: at("von-monat-select"), fromYear: at("von-jahr-input"), toMonth: at("bis-monat-select"), toYear: at("bis-jahr-input"), text: at("beschreibung-textarea") };
const isCancel = (s: Stop) => s.element === "button#erfassen-modal-abbrechen";
const isSave = (s: Stop) => s.element === "button#erfassen-modal-ok";
const isClose = (s: Stop) => s.element === "button#erfassen-modal-close";

/** Types an occupation and takes the first suggestion. The suggestions are invented, the widget is original. */
async function chooseOccupation(hand: Hand) {
  await hand.type("Buchh", 1100);
  await hand.press("ArrowDown");
  const chosen = await hand.press("Enter", 200);
  const value = await hand.page.locator("#Berufspraxis-beruf-input").inputValue();
  precondition(field.occupation(chosen) && value !== "" && value !== "Buchh" && await hand.page.locator("[role=listbox]").count() === 0, `an occupation is chosen, field "${value}", focus on ${brief(chosen)}`);
}
/** What the field with the focus holds, for a select the chosen text. */
const held = (hand: Hand) => hand.page.evaluate(() => { const e = document.activeElement as HTMLInputElement | HTMLSelectElement; return e instanceof HTMLSelectElement ? (e.selectedOptions[0]?.textContent ?? "").trim() : e.value; });
/** Goes to a field, types, and makes sure that the text arrived there. */
async function put(hand: Hand, where: keyof typeof field, text: string, after?: number) {
  await hand.reach(field[where]);
  const stop = await hand.type(text, after);
  const now = await held(hand);
  precondition(field[where](stop) && now === text, `"${text}" is in the field ${where}, which holds "${now}"`);
}
/** Months are typed in letters that exist as keys. Playwright inserts any other letter as text, and it ends up in a different field. */
type Dates = Partial<Record<"fromMonth" | "fromYear" | "toMonth" | "toYear", string>>;
async function fill(hand: Hand, x: Readonly<{ occupation?: boolean; employer?: string } & Dates>) {
  if (x.occupation) await chooseOccupation(hand);
  if (x.employer) await put(hand, "employer", x.employer);
  for (const f of ["fromMonth", "fromYear", "toMonth", "toYear"] as const) {
    if (x[f]) await put(hand, f, x[f], 100);
  }
}

// Escape, pressed in different conditions, and the way back to the same place.
const conditions: Record<string, Readonly<{ where: keyof typeof field; listOpen: 0 | 1; onSuggestion?: true; reach: (hand: Hand) => Promise<unknown> }>> = {
  "first field, untouched": { where: "occupation", listOpen: 0, reach: async () => undefined },
  "first field, text typed, list open": { where: "occupation", listOpen: 1, reach: (h) => h.type("Buchh", 1100) },
  "first field, text typed, before the list appears": { where: "occupation", listOpen: 0, reach: (h) => h.type("Buchh", 50) },
  "first field, suggestion has the focus": { where: "occupation", listOpen: 1, onSuggestion: true, reach: async (h) => { await h.type("Buchh", 1100); await h.press("ArrowDown"); } },
  "employer, text typed": { where: "employer", listOpen: 0, reach: (h) => put(h, "employer", "Buchhandlung Beispiel") },
  "start month": { where: "fromMonth", listOpen: 0, reach: (h) => h.reach(field.fromMonth) },
  "end year, everything typed": { where: "toYear", listOpen: 0, reach: (h) => fill(h, { occupation: true, employer: "Buchhandlung Beispiel", fromMonth: "Mai", fromYear: "2024", toMonth: "Juni", toYear: "2025" }) },
  "description, text typed": { where: "text", listOpen: 0, reach: (h) => put(h, "text", "Beratung und Verkauf") },
};
for (const [name, { where, listOpen, onSuggestion, reach }] of Object.entries(conditions)) {
  // A suggestion disappears with its list, so the place to return to is always the field.
  const home = field[where];
  /** From a reset to the moment after Escape. The state before the key is checked, not assumed. */
  const escaped = async () => {
    const { session, hand } = await openCv("profile-empty");
    await openEditor(hand);
    await reach(hand);
    const before = await hand.see();
    const lists = () => session.page.locator("[role=listbox]").count();
    const open = await lists();
    precondition(onSuggestion ? before.role === "option" : home(before), `the focus is ${onSuggestion ? "on a suggestion" : `in the field ${where}`}, not on ${brief(before)}`);
    precondition(open === listOpen, `${listOpen} open lists, not ${open}`);
    const typed = await values(session);
    hand.count();
    const after = await hand.press("Escape", fade);
    const outcome = { open: await dialogs(session).count(), listOpen: await lists(), valuesKept: JSON.stringify(await values(session)) === JSON.stringify(typed) };
    return { session, hand, typed, seen: { before: brief(before), listOpenBefore: open, after: brief(after), samePlace: home(after), indicatorAfter: after.indicator, outcome } };
  };
  test(`editor: escape, ${name}`, async ({}, info) => {
    const one = await escaped();
    // Taken here, because the way back below moves the focus again.
    if (name === "end year, everything typed") await picture(one.session.page, info, "editor-after-escape");
    if (one.seen.samePlace) { record(info, { ...one.seen, wayBack: "not needed" }); await one.session.close(); return; }
    const forward = await one.hand.until(home, "Tab", 30);
    await one.session.close();
    // The other direction starts from a reset of its own, so neither count depends on what the other one left behind.
    const two = await escaped();
    precondition(JSON.stringify([two.seen, two.typed]) === JSON.stringify([one.seen, one.typed]), "both directions start from the same state");
    const backward = await two.hand.until(home, "Shift+Tab", 30);
    await two.session.close();
    const way = (w: typeof forward) => (w.reached ? w.stops.length : null);
    record(info, { ...one.seen, wayBack: { startedFrom: "a reset for each direction", tab: way(forward), shiftTab: way(backward), firstStops: { tab: brief(forward.stops[0]!), shiftTab: brief(backward.stops[0]!) } } });
  });
}

test("editor: typing after escape", async ({}, info) => {
  const { session, hand } = await openCv("profile-empty");
  await openEditor(hand);
  await put(hand, "employer", "Buchhandlung");
  await hand.press("Escape", fade);
  const before = await values(session);
  await hand.type(" Beispiel");
  record(info, { before, after: await values(session), focus: brief(await hand.see()) });
  await session.close();
});

test("editor: leaving with cancel after escape, by keyboard", async ({}, info) => {
  const { session, hand } = await openCv();
  const { opener } = await openEditor(hand);
  await hand.press("Escape", fade);
  hand.count();
  const { stops } = await hand.reach(isCancel);
  await hand.press("Enter", fade);
  const effort = hand.count();
  const after = await hand.see();
  record(info, { opener: brief(opener), stopsToCancel: stops.map(brief), effort, open: await dialogs(session).count(), after: brief(after), sameElementAsOpener: after.id === opener.id, next: brief(await hand.press("Tab")) });
  await session.close();
});

test("editor: keyboard order, both directions", async ({}, info) => {
  const { session, hand } = await openCv();
  const { first } = await openEditor(hand);
  const forward = await hand.until((s) => s.id === first.id, "Tab", 30);
  const backward = await hand.until((s) => s.id === first.id, "Shift+Tab", 30);
  const all = [first, ...forward.stops];
  const indicators: string[] = [];
  for (const { element } of all.slice(1)) indicators.push(`${element}: ${(await hand.press("Tab", 400)).indicator}`);
  record(info, { first: brief(first), forward: forward.stops.map(brief), backward: backward.stops.map(brief), leftDialog: all.filter((s) => !s.within.some((w) => w.startsWith("dialog"))).map(brief), indicators, covered: all.filter((s) => !s.covered.startsWith("0/")).map((s) => `${brief(s)} ${s.covered}`) });
  await session.close();
});

test("editor: names, states and groups of the fields", async ({}, info) => {
  const { session, hand } = await openCv("profile-empty");
  const { first } = await openEditor(hand);
  const describe = (s: Stop) => ({ element: s.element, role: s.role, name: s.name, description: s.description, states: s.states, within: s.within });
  const round = async (start: Stop) => [start, ...(await hand.reach((s) => s.id === start.id, "Tab", 30)).stops];
  const firstRound = (await round(first)).slice(0, -1);
  const secondRound = (await round(first)).slice(0, -1);
  const markup = await session.page.locator("#erfassen-modal").evaluate((d) => ({
    dialog: { label: d.getAttribute("aria-label"), labelledby: d.getAttribute("aria-labelledby"), title: d.querySelector(".modal-title")?.textContent?.trim(), titleElement: d.querySelector(".modal-title")?.localName },
    hint: d.querySelector(".ba-required-hint")?.textContent?.trim() ?? null,
    fields: [...d.querySelectorAll("input,select,textarea")].map((e) => ({ id: e.id, required: e.hasAttribute("required"), ariaRequired: e.getAttribute("aria-required"), ariaInvalid: e.getAttribute("aria-invalid"), ariaLabel: e.getAttribute("aria-label"), labels: [...((e as HTMLInputElement).labels ?? [])].map((l) => l.textContent?.trim()), placeholder: e.getAttribute("placeholder"), autocomplete: e.getAttribute("autocomplete") })),
    legends: [...d.querySelectorAll("legend")].map((l) => ({ text: l.textContent?.trim(), after: getComputedStyle(l, "::after").content, textsInGroup: [...l.parentElement!.querySelectorAll("legend, label, p")].map((e) => e.textContent!.trim()).filter(Boolean) })),
  }));
  record(info, { firstRound: firstRound.map(describe), secondRound: secondRound.map(describe), markup, dialogName: (await hand.look(dialogs(session))).name, snapshot: await dialogs(session).ariaSnapshot() });
  await picture(session.page, info, "editor-open");
  await session.close();
});

// Saving with different things missing, then the way to a saved draft.
const complete = { fromMonth: "Mai", fromYear: "2024", toMonth: "Juni", toYear: "2025" };
const cases: Record<string, { given: Parameters<typeof fill>[1]; expectedField: keyof typeof field }> = {
  "nothing filled in": { given: {}, expectedField: "occupation" },
  "end left empty": { given: { occupation: true, fromMonth: "Mai", fromYear: "2024" }, expectedField: "toMonth" },
  "only the occupation missing": { given: complete, expectedField: "occupation" },
  "both dates missing": { given: { occupation: true }, expectedField: "fromMonth" },
  "start year missing": { given: { occupation: true, fromMonth: "Mai", toMonth: "Juni", toYear: "2025" }, expectedField: "fromYear" },
  "end year missing": { given: { occupation: true, fromMonth: "Mai", fromYear: "2024", toMonth: "Juni" }, expectedField: "toYear" },
  "end before start": { given: { occupation: true, fromMonth: "Mai", fromYear: "2024", toMonth: "Juni", toYear: "2023" }, expectedField: "toYear" },
  "year with two digits": { given: { occupation: true, fromMonth: "Mai", fromYear: "24", toMonth: "Juni", toYear: "2025" }, expectedField: "fromYear" },
  "occupation typed but not chosen": { given: { ...complete }, expectedField: "occupation" },
};
for (const [name, { given, expectedField }] of Object.entries(cases))
  test(`editor: save, ${name}`, async ({}, info) => {
    const { session, hand } = await openCv("profile-empty");
    await openEditor(hand);
    if (name === "occupation typed but not chosen") await hand.type("Buchhandel Musterberuf", 1100);
    await fill(hand, given);
    const atField = await messages(session);
    await hand.reach(isSave);
    const beforeSave = await messages(session);
    const heard = await listen(session.page);
    hand.count();
    const save = await hand.see();
    const after = await hand.press("Enter", fade);
    const open = await dialogs(session).count();
    const invalid = open ? await session.page.locator("#erfassen-modal").evaluate((d) => [...d.querySelectorAll(".ng-invalid")].map((e) => `${e.localName}${e.id ? `#${e.id}` : ""}`)) : [];
    const shown = open ? await messages(session) : [];
    const groups = open ? await hand.groups() : [];
    const savedRow = open ? null : await session.page.getByRole("table", { name: "Berufliche Tätigkeiten" }).getByRole("row").nth(1).getByRole("cell").allInnerTexts();
    const target = field[expectedField];
    // From where the focus is after saving to the first field that needs a correction.
    const way = !open || target(after) ? [] : (await hand.reach(target, "Tab", 30)).stops;
    const back = !open || target(after) ? [] : (await (async () => { await hand.reach(isSave, "Tab", 30); return hand.reach(target, "Shift+Tab", 30); })()).stops;
    record(info, {
      messagesWhileFilling: atField, messagesBeforeSave: beforeSave, stillOpen: open, after: { stop: brief(after), description: after.description, states: after.states, indicator: after.indicator }, focusStayedOnSave: after.id === save.id,
      shown, groups, savedRow, heard: await heard(), invalid, onTheFieldToCorrect: target(after), keysToTheField: { tab: way.length, shiftTabFromSave: back.length },
    });
    await picture(session.page, info, `editor-save-${name.replace(/ /g, "-")}`);
    await session.close();
  });

test("editor: correcting an end before the start until it is saved", async ({}, info) => {
  const { session, hand } = await openCv("profile-empty");
  await openEditor(hand);
  await fill(hand, { occupation: true, fromMonth: "Mai", fromYear: "2024", toMonth: "Juni", toYear: "2023" });
  await hand.reach(isSave);
  await hand.press("Enter", fade);
  hand.count();
  const { stops } = await hand.reach(field.toYear, "Tab", 30);
  await hand.page.keyboard.press("ControlOrMeta+a");
  await hand.type("2025", 200);
  precondition(await held(hand) === "2025", "the corrected year is in the field");
  const whileTyping = await messages(session);
  await hand.reach(isSave);
  const beforeSaving = await messages(session);
  await hand.press("Enter", fade + 300);
  record(info, { stops: stops.map(brief), effort: hand.count(), plus: "one shortcut to select the wrong year", whileTyping, beforeSaving, open: await dialogs(session).count(), focus: brief(await hand.see()) });
  await session.close();
});

// Leaving with something typed. Cancelling on purpose and losing data by accident are different things, so each exit is separate.
const exits: Record<string, (hand: Hand, session: Awaited<ReturnType<typeof openCv>>["session"]) => Promise<unknown>> = {
  "cancel button": async (h) => { await h.reach(isCancel); await h.press("Enter", fade); },
  "close button": async (h) => { await h.reach(isClose); await h.press("Enter", fade); },
  "click beside the dialog": async (_, s) => { await s.page.mouse.click(8, 430); await s.page.waitForTimeout(fade); },
  "browser reload": async (_, s) => { await s.page.reload().catch(() => undefined); await s.page.waitForTimeout(fade * 4); },
};
for (const [name, leave] of Object.entries(exits))
  test(`editor: leaving with typed data, ${name}`, async ({}, info) => {
    const { session, hand } = await openCv("profile-empty");
    const asked: string[] = [];
    session.page.on("dialog", (d) => { asked.push(d.type()); void d.accept(); });
    await openEditor(hand);
    await fill(hand, { occupation: true, employer: "Buchhandlung Beispiel", fromMonth: "Mai" });
    const typed = await values(session);
    const url = session.page.url();
    const beforeLeaving = brief(await hand.see());
    await leave(hand, session);
    const left = { open: await dialogs(session).count(), names: await dialogs(session).evaluateAll((all) => all.map((d) => d.getAttribute("aria-label"))), sameAddress: session.page.url() === url, address: session.page.url().split("?")[0], browserAsked: asked, focus: brief(await hand.see()) };
    let reopened: unknown = "the editor is still open or the page changed";
    if (left.open === 0 && left.sameAddress) {
      const add = session.page.getByRole("button", { name: /^Eintrag hinzufügen: Ihre beruflichen/ });
      await add.press("Enter"); // setup
      await session.page.waitForTimeout(fade + 400);
      reopened = await values(session);
    }
    record(info, { typed, beforeLeaving, left, reopened });
    await session.close();
  });

test("editor: leaving with typed data, browser back to the profile", async ({}, info) => {
  const session = await begin(signedInExperience, "profile-empty");
  const { page } = session;
  const asked: string[] = [];
  page.on("dialog", (d) => { asked.push(d.type()); void d.accept(); });
  // Setup: the way from the profile is examined elsewhere.
  await page.getByRole("link", { name: "Abschlüsse und Berufserfahrung erfassen" }).press("Enter");
  await page.getByRole("heading", { level: 1, name: "Ihre Abschlüsse und Berufserfahrung" }).waitFor();
  await settled(session);
  await declineCookies(session);
  const hand = await Hand.on(session);
  await openEditor(hand);
  await fill(hand, { occupation: true, employer: "Buchhandlung Beispiel", fromMonth: "Mai" });
  const typed = await values(session);
  await page.goBack().catch(() => undefined);
  await settled(session);
  const afterBack = { address: page.url().split("?")[0], dialogs: await dialogs(session).count(), browserAsked: asked };
  await page.goForward().catch(() => undefined);
  await settled(session);
  const afterForward = { address: page.url().split("?")[0], editorOpen: await dialogs(session).count() };
  const add = page.getByRole("button", { name: /^Eintrag hinzufügen: Ihre beruflichen/ });
  if (afterForward.editorOpen === 0) { await add.press("Enter"); await page.waitForTimeout(fade + 400); }
  record(info, { typed, afterBack, afterForward, valuesAfterReopening: await values(session), limitation: "Playwright turns off the browser's back/forward cache" });
  await session.close();
});

test("editor: suggestions with arrow, tab, escape and further typing", async ({}, info) => {
  const { session, hand } = await openCv("profile-empty");
  const { page } = session;
  await openEditor(hand);
  const input = page.locator("#Berufspraxis-beruf-input");
  const state = async (label: string, s?: Stop) => {
    const stop = s ?? (await hand.see());
    return { step: label, focus: brief(stop), active: stop.active, states: stop.states, value: await input.inputValue(), listOpen: await page.locator("[role=listbox]").count(),
      relation: await input.evaluate((e) => ({ controls: e.getAttribute("aria-controls"), controlsExists: !!document.getElementById(e.getAttribute("aria-controls") ?? ""), expanded: e.getAttribute("aria-expanded"), activedescendant: e.getAttribute("aria-activedescendant"), activeExists: !!document.getElementById(e.getAttribute("aria-activedescendant") ?? "") })) };
  };
  const heard = await listen(page);
  const steps = [await state("opened")];
  steps.push(await state("typed Buchh", await hand.type("Buchh", 1100)));
  await picture(page, info, "editor-suggestions");
  const list = await page.locator("[role=listbox]").evaluate((l) => ({ label: l.getAttribute("aria-label"), children: [...l.children].map((c) => ({ tag: c.localName, role: c.getAttribute("role"), inner: [...c.children].map((x) => `${x.localName}[${x.getAttribute("role")}] tabindex=${x.getAttribute("tabindex")}`) })) }));
  steps.push(await state("arrow down", await hand.press("ArrowDown")));
  steps.push(await state("arrow down again", await hand.press("ArrowDown")));
  steps.push(await state("typed a letter while a suggestion has the focus", await hand.type("i", 1100)));
  await hand.press("ArrowDown");
  steps.push(await state("arrow down", await hand.see()));
  steps.push(await state("escape", await hand.press("Escape", fade)));
  await hand.type("x", 1100);
  steps.push(await state("typed x, no match"));
  await hand.press("Backspace", 1100);
  steps.push(await state("removed x"));
  await hand.press("ArrowDown");
  steps.push(await state("tab on a suggestion", await hand.press("Tab", 300)));
  record(info, { list, steps, heard: await heard() });
  await session.close();
});

test("editor: an entry from page start to saved draft with the keyboard only", async ({}, info) => {
  const { session, hand } = await openCv("profile-empty");
  const { opener } = await openEditor(hand);
  const toEditor = hand.count();
  await fill(hand, { occupation: true, employer: "Buchhandlung Beispiel", fromMonth: "Mai", fromYear: "2024", toMonth: "Juni", toYear: "2025" });
  const filled = await values(session);
  await hand.reach(isSave);
  const heard = await listen(session.page);
  await hand.press("Enter", fade + 500);
  const inEditor = hand.count();
  const saved = await hand.see();
  const table = await session.page.getByRole("table", { name: "Berufliche Tätigkeiten" }).ariaSnapshot();
  await picture(session.page, info, "cv-draft-saved", true);
  const texts = await heard();
  const next = [];
  for (let i = 0; i < 3; i++) next.push(brief(await hand.press("Tab")));
  const back = await hand.until((s) => /^Eintrag (bearbeiten|löschen)/.test(s.name), "Shift+Tab", 12);
  record(info, { toEditor, filled, inEditor, saved: brief(saved), sameElementAsOpener: saved.id === opener.id, heard: texts, table, next, draftActionsBefore: back.stops.map(brief), pageText: await session.page.locator("main").innerText() });
  await session.close();
});

test("editor: changing and deleting a draft", async ({}, info) => {
  const { session, hand } = await openCv("profile-empty");
  await openEditor(hand);
  await fill(hand, { occupation: true, fromMonth: "Mai", fromYear: "2024", toMonth: "Juni", toYear: "2025" });
  await hand.reach(isSave);
  await hand.press("Enter", fade + 500);
  precondition(await dialogs(session).count() === 0, "the draft is saved and the editor closed");
  const edit = await hand.reach((s) => s.name.startsWith("Eintrag bearbeiten"), "Shift+Tab", 12);
  const editor = await hand.press("Enter", fade + 400);
  const editorDialog = await dialogs(session).ariaSnapshot().then((t) => t.split("\n").slice(0, 6));
  await hand.reach(isSave);
  const afterEdit = await hand.press("Enter", fade + 800);
  const remove = await hand.reach((s) => s.name.startsWith("Eintrag löschen"), "Shift+Tab", 60);
  const heard = await listen(session.page);
  const pressed = await hand.press("Enter", fade + 800);
  const asked = await dialogs(session).count();
  const question = asked ? await dialogs(session).ariaSnapshot() : null;
  const relation = asked ? await dialogs(session).evaluate((d) => ({ label: d.getAttribute("aria-label"), labelledby: d.getAttribute("aria-labelledby"), describedby: d.getAttribute("aria-describedby"), focusDescription: document.activeElement?.getAttribute("aria-describedby") ?? null })) : null;
  await picture(session.page, info, "cv-delete-question");
  const dialogName = asked ? (await hand.look(dialogs(session))).name : null;
  await hand.reach((s) => s.role === "button" && s.name === "Ja", "Tab", 6);
  const texts = await heard();
  const confirmed = await hand.press("Enter", fade + 900);
  const rows = await session.page.getByRole("table", { name: "Berufliche Tätigkeiten" }).getByRole("row").count();
  await picture(session.page, info, "cv-draft-deleted");
  const afterwards = [];
  for (let i = 0; i < 3; i++) afterwards.push(brief(await hand.press("Tab")));
  record(info, {
    edit: edit.stops.map(brief), editorFirstFocus: brief(editor), editorDialog, afterEdit: brief(afterEdit), sameElementAsEdit: afterEdit.id === edit.reached.id,
    remove: brief(remove.reached), afterDeletePressed: brief(pressed), dialog: question, dialogName, relation,
    confirmed: { focus: brief(confirmed), element: confirmed.element, inView: confirmed.inView }, rowsLeft: rows - 1, heardBeforeConfirming: texts, heard: await heard(), nextStops: afterwards,
  });
  await session.close();
});

test("editor: page address and capture used", async ({}, info) => {
  const { session } = await openCv();
  record(info, { chromium: session.browserVersion, start: cvPage.startUrl });
  expect(session.boundaries).toEqual([]);
  await session.close();
});
