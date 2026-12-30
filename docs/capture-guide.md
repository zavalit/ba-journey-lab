# Capture guide

A raw recording can contain sign-in data and personal data, even after Chrome's own sanitizing. `capture:sanitize` keeps the public frontend files and reduces API responses to field names and types. It then searches its output for every recorded value, and writes nothing if one got through. Messages name positions, never values.

Only record material you may use for this purpose. Never record a login page, and never enter invented data into the real service.

The tool also refuses a recording that does not contain the page named after `--page`, and lists the pages it found.

| Capture | Content |
| --- | --- |
| `a01-profile-2026-12-30` | Profile page, signed in |
| `a01-shell-texts` | Header and footer texts, signed out |
| `a01-cv` | CV page and editor, signed in |
| `p01-guidance` | Guidance page, signed out |

These are the names the apps look for. None of them is part of this repository.

## Optional: the popovers of the CV page

On the CV page, the description of an entry opens in a popover. Its code was not loaded during the recording. In a Guest window with recording on, open these two addresses and export:

- `https://www.arbeitsagentur.de/arbeitslos-melden/chunk-A4NKCIKI.js`
- `https://www.arbeitsagentur.de/arbeitslos-melden/chunk-7M4TENOD.js`

```sh
pnpm capture:sanitize -- <popovers.har> a01-cv-popovers --page https://www.arbeitsagentur.de/arbeitslos-melden/chunk-A4NKCIKI.js --signed-out
```

The names change with every new version of the BA application. If an address no longer exists, skip this. The app picks the capture up by its name.

## P01: the public guidance page, signed out

1. Open a Chrome **Guest window**, then DevTools > Network. Tick *Preserve log* and *Disable cache*.
2. Load the [guidance page](https://www.arbeitsagentur.de/arbeitslos-arbeit-finden/arbeitslosengeld/ihre-schritte-wenn-sie-arbeitslos-werden/wie-sie-sich-arbeitsuchend-melden). Note your choice in the cookie dialog.
3. Open the FAQ about registering without a Freischaltcode. Close it. Press Tab once.
4. Export with the download icon ("Export HAR (sanitized)"), then:

```sh
pnpm capture:sanitize -- <p01.har> p01-guidance --page https://www.arbeitsagentur.de/arbeitslos-arbeit-finden/arbeitslosengeld/ihre-schritte-wenn-sie-arbeitslos-werden/wie-sie-sich-arbeitsuchend-melden --signed-out
```

`--signed-out` states that nobody was signed in. Values in addresses, such as the number of a video, then count as part of the page. The tool refuses this if the recording shows any trace of a login.

Please also note: window size, what appeared and disappeared, and where focus went after Tab. A recording contains none of this.

*Why a HAR and not "Save page":* a saved page has already been changed by its scripts and may not start correctly a second time.

## A01: the CV page and editor, signed in

This page shows a real CV, so the raw recording must stay with the person who made it.

1. Sign in, open the profile, start recording, and follow "Abschlüsse und Berufserfahrung erfassen".
2. Open the form for a new employment entry. Look at it, then cancel. **Enter and save nothing.**
3. Export to a folder outside this project. If someone else maintains the workspace, run the command yourself and share only its printed summary:

```sh
pnpm capture:sanitize -- <cv.har> a01-cv --page https://www.arbeitsagentur.de/arbeitslos-melden/pd/lebenslauf --public-text a01-shell-texts
```

4. Delete the raw file once the import has worked. Sign out.

`--public-text` names a capture that was recorded signed out. A word that also stands in its texts, such as the name of a benefit in the main menu, is then not treated as personal. Sign-in values and identifiers always block, whatever that capture contains.

If the command reports blocking positions, nothing was written. Those lines contain no values and can be shared to find the cause.
