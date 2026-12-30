# Journeys

Status words: `missing-input` (original files absent), `static-only` (readable, not runnable), `runnable` (works locally, no comparison documented), `matched` (compared and equal, only for what is listed), `divergent` (compared and different).

## A01 Complete professional experience

Capture `a01-profile-2026-12-30`: Chrome 159, macOS, German page in an English-language browser. 141 files, 26 API shapes. Capture `a01-shell-texts` adds the header texts, the footer texts and one logo, recorded signed out.

| Step | Status | Evidence |
| --- | --- | --- |
| Profile page loads, with header and footer | `runnable` | Smoke test with all four fixtures records headings, landmarks and controls |
| "Sektionen anordnen" dialog opens, closes with Escape | `runnable` | Smoke test records focus before, inside and after |
| Reach "Abschlüsse und Berufserfahrung erfassen" by keyboard | `runnable` | 36 Tab presses with `profile-populated`; order not checked on the real page |
| Activate any of the 37 controls in the content | `runnable` | Smoke test uses each one from a clean page and records where it leads |
| Activate the CV link | `runnable` | Opens the CV page, a separate application at `www.arbeitsagentur.de/arbeitslos-melden/pd/lebenslauf`. Its cookie dialog appears first and takes the focus. |
| CV page shows the sections and entries | `runnable` | Smoke test with all four fixtures |
| Reach "Eintrag hinzufügen" for employment by keyboard | `runnable` | 13 Tab presses with `profile-populated`, after the cookie dialog |
| Editor opens, focus moves to "Beruf" | `matched` | Confirmed on the real page |
| Keyboard order inside the editor | `runnable` | 13 stops, then it starts over |
| Escape in the editor, which stays open | `matched` | Confirmed on the real page. Not compared: locally, focus moves to the dialog itself. |
| Cancel, focus returns to "Eintrag hinzufügen" | `matched` | Confirmed on the real page |
| Save an empty form | `runnable` | Two messages appear and focus moves to "Beruf" |
| Fill in and save an entry | `runnable` with an assumed answer | The entry appears as "noch nicht übermittelt" and focus returns to "Eintrag hinzufügen". See [fidelity](fidelity.md) for the assumption. |
| Open the description of an entry | `missing-input` | Needs the code of the popovers, see [capture guide](capture-guide.md) |
| Submit the list ("Angaben übermitteln") | `missing-input` | Outside this journey. It has no local answer, so the page shows its own error dialog. |

The CV page comes from the capture `a01-cv`: Chrome 159, macOS, 119 files, 26 API shapes.

## P01 Information about a missing activation code

Capture `p01-guidance`: Chrome 159, macOS, recorded signed out. 61 files, 2 API shapes. The fixture is a first visit, so the cookie dialog appears. The tests decline all cookies.

| Step | Status | Evidence |
| --- | --- | --- |
| Guidance page loads, cookie dialog | `runnable` | Focus starts on the button that closes the dialog |
| Reach the question about the missing Freischaltcode by keyboard | `runnable` | 25 Tab presses after the cookie dialog. The question is closed. |
| Open the question with Enter, focus stays on it | `matched` | Confirmed on the real page. The answer appears below. |
| Close it with Enter, then Tab leads to "Warum benötige ich einen Freischaltcode?" | `matched` | Confirmed on the real page |
| Registration entry "Arbeitsuchend melden" | `runnable` up to the boundary | Requests `https://web.arbeitsagentur.de/vermittlung/oalo-ui/pd/arbeitsuchendmeldung?reglevel=pin` |

## Fixtures

| Name | Condition |
| --- | --- |
| `profile-empty` | Fictional person without messages, benefits, registrations or CV entries |
| `profile-populated` | Fictional jobseeker with messages, placement offers, an approved benefit and four CV entries |
| `profile-long-content` | Like `profile-populated`, with twelve CV entries, some with very long names |
| `profile-incomplete` | Like `profile-populated`, with two CV entries that lack every optional value |
| `public-default` | Signed-out visitor, nothing stored |

Every start uses new data. Entries saved in one session are gone in the next.
