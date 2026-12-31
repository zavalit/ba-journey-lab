# Fidelity of the local pages

## Behaviour confirmed on the real pages

These five steps were checked by hand on the live pages in December 2026, on macOS, in a window of 1120 x 861. The smoke tests require them. Each was checked once, by one person.

| Page | Step | Real page and local page |
| --- | --- | --- |
| P01 | Open the question about the missing Freischaltcode with Enter | Focus stays on the question |
| P01 | Close it with Enter, press Tab once | Focus is on "Warum benötige ich einen Freischaltcode?" |
| CV page | Open "Eintrag hinzufügen" under "Berufliche Tätigkeiten" | Focus is on "Beruf" |
| CV page | Press Escape | The editor stays open |
| CV page | Choose "Abbrechen" | Focus is back on "Eintrag hinzufügen" |

A screenshot of the P01 question list agrees by eye with the local page: header, questions, line breaks and the button to the top. Both pages also log the same error once per load, `Cannot set properties of null (setting 'innerText')` in `832-e9a536ca515e825d.js`, so this workspace does not cause it.

## Not compared

The profile page: no comparison is documented here. `pnpm compare:reference` can compare its structure with markup copied from the real page. Texts are compared only if BA's own files contain them, and the report stays in `.private/`.

The rest of the CV page and of P01, including the number and order of keyboard stops. No accessible name was read from a real page with a tool.

## Differences from the real setting

| Difference | Effect |
| --- | --- |
| Chromium 156 instead of Chrome 159 | Computed names and focus may differ in detail |
| Window 1120 x 861 | Measured on the real P01 page and used for all pages. The size during the recordings is unknown. At 1280 x 900 all recorded observations were the same. |
| Fictional session, 12 hours, login level 1 (basic), no groups, token version `local-fixture` | Groups and token version of a real session are unknown. The header shows the profile menu and the login level only if a token version is present. The benefits section logs an error about the missing group and continues. |
| Service workers and WebSockets blocked | No captured script registers a service worker on this page |
| Requests without a local answer fail as if offline | See the list below |
| First visit on every start | The cookie dialog appears on the CV page and on P01. A returning visitor does not see it. |
| Saving an entry | Never recorded, because nothing was saved in the real service. Address and fields come from the original code. The success code is an assumption, and the local service accepts everything the form lets through. |
| Suggestions for "Beruf" and "Ort" | Never recorded. The fields come from the original code, the few suggestions are invented, and so is their order. |

With `pnpm mesh`, another browser reads the same answers through a proxy. `pnpm test:origin` compares the structure of the three start pages with the lab's own browser: no difference. Behaviour after that was not compared. Known differences: the referrer of the first page is empty, a leaving link ends with status 205 instead of an aborted request, and there is no page zoom.

Requests that fail locally:

| Page | Request | Effect |
| --- | --- | --- |
| Profile | An error log the page tries to send | None visible |
| CV page | `chunk-A4NKCIKI.js`, the code of the help popovers | The description of an entry does not open. The same applies to any other popover on this page. |
| P01 | `e.video-cdn.net`, the video player of another company | The frame stays empty. Its controls are missing from the keyboard order. |

On every page, the code of the login fallback is requested in some local runs only. The tests ignore this one request. Whether it varies on the live pages too was not checked.

Two more errors appear in the local browser console: the notice box fails to read an empty file (`hinweis.json`), and the benefits section cannot parse a login level. They were not looked for on the live pages, and the fixtures may cause them.

## Timing seen locally

This is about running the tests. It is not a finding about the BA website, because it was not checked on the live page.

In the captured code, each section checks once per second whether it is visible, and the "Sektionen anordnen" dialog lists what the last check saw. When a test opened the dialog within the first second, a section could be missing: in 1 of 12 local runs without an extra wait, and in none of 12 with one. The smoke tests therefore wait for that check.

## Not captured

112 files are referenced but were not loaded in the recording. Most belong to settings, to business customers, or are older font formats. `pnpm capture:inspect -- .private/captures/a01-profile-2026-12-30 --all` lists them. Opening an area that needs one shows up in the traffic summary.

## For anyone writing tools

In the captured pages, some components (built with Stencil) override `children`, `childNodes` and `textContent` and leave out what they rendered themselves. Code that reads these properties silently misses whole sections, including the CV link. Use the native getters, as `packages/local-runtime/src/outline.ts` does, or Playwright locators.
