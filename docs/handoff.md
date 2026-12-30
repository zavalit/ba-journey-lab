# Handoff to Spike 1

## Ready to investigate

On the profile page, including header and footer, with `profile-populated` or `profile-empty`:

- how a jobseeker finds the way to "Abschlüsse und Berufserfahrung erfassen": wording, position, headings, number of keyboard stops
- the "Sektionen anordnen" dialog: entering, leaving, focus
- the cards for contact, documents, benefits and job search
- the header: search, notifications, login level, profile menu, main menu

On the CV page, with any of the four profile fixtures:

- the sections, their headings and tables, and the entries in them
- the editor for employment: entering, keyboard order, names of the fields, validation messages, cancelling
- saving an entry, and where focus goes afterwards

On the public guidance page:

- how a visitor finds the question about a missing Freischaltcode, among eleven questions in two groups
- opening and closing the answer, and the next keyboard stop
- the way to the registration entry

Five steps are confirmed on the real pages: opening and closing the question, the next keyboard stop, and opening, Escape and cancelling in the editor. They are listed in [fidelity.md](fidelity.md) and can support claims about the BA, for the captured version. Everything else was seen locally only and needs a check on the real page before it is called a BA defect.

## Not evidence about the BA

| Observation | Reason |
| --- | --- |
| Any count, date, name or status on the page | Invented |
| Sections that are present or absent | Depends on the fixture |
| "Profil bearbeiten" and "Persönliche Daten ändern" lead to an empty page | They open the settings inside the app, whose code was not captured |
| "Profil wechseln" ends at a BA error address (503) | The login server cannot be reached from here |
| Links open a blank tab or do nothing | Their target lies outside the capture. The launcher lists it when the window closes. |
| Error message, toast | Code not captured |
| Saving a new section order | No answer was recorded, so saving fails locally |
| **Which suggestions appear for "Beruf" and "Ort", and in which order** | Invented |
| How the BA reacts to a saved entry: checks, errors, delays | The local service accepts everything at once |
| The description of an entry does not open on the CV page | Code of the popovers not captured |
| The video on the guidance page is empty | It belongs to another company and was not captured. Keyboard stops inside it are missing. |
| "Angaben übermitteln" ends in an error dialog | Submitting has no local answer |

## Cannot be investigated yet

- What the BA does after "Angaben übermitteln".
- Failed or slow saving. The original code has messages for it, but no fixture triggers them.
- Settings inside the profile, and the registration itself behind "Arbeitsuchend melden".

## Next input

None is required. One small optional recording would make the descriptions of entries open, see [capture-guide.md](capture-guide.md). When Spike 1 finds something outside the five confirmed steps, ask for a check of exactly that step on the real page.
