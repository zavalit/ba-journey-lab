# BA journey lab

A workspace that runs original frontend files of the Bundesagentur für Arbeit (BA) on this machine, without any network and with a fictional person. It exists so that two journeys can be studied repeatedly without touching the real service.

This is an independent project. It is not affiliated with or endorsed by the BA.

**No BA files are included.** They have to be recorded by each user, for their own use, and live in `.private/`, which git ignores. Do not commit, publish or share them. Nothing here is a replica of the BA website: without a recording, a path is reported as missing, and the tests that need it are skipped. [docs/capture-guide.md](docs/capture-guide.md) explains how to record.

The status below is that of the recordings used during development.

| Path | Status |
| --- | --- |
| A01 signed-in: profile page | Runs. No comparison with the real page is documented here. |
| A01 signed-in: CV page and work-experience editor | Runs, including validation, cancelling and saving a fictional entry. Opening, Escape and cancelling confirmed on the real page. |
| P01 public: registration without an activation code | Runs up to the registration entry. Opening, closing and the next keyboard stop confirmed on the real page. |

[docs/handoff.md](docs/handoff.md) says what may and may not be concluded from this.

## Start

Requires macOS, Node 22.18 or later in the 22 line, and pnpm 10.30.2.

```sh
pnpm install
pnpm exec playwright-core install chromium   # once, if this Chromium is not installed yet
pnpm isolation:check
pnpm dev:signed-in                           # opens a window; close it to end
```

| Command | What it does |
| --- | --- |
| `pnpm check` | Type check and workspace contracts: private files invisible to git, package boundaries, pinned versions |
| `pnpm test` | Unit tests with samples owned by this project |
| `pnpm test:smoke` | Interaction checks, each run twice from a reset and compared |
| `pnpm test:origin` | What a browser of another tool gets to see through the one open port, compared with the lab's own browser |
| `pnpm mesh -- <suite file>` | Runs a suite of Mesh against the local pages, see [below](#test-with-mesh) |
| `pnpm investigate` | Investigation probes in `tests/spike-1`, each run twice from a reset. They record what happens and judge nothing. Takes about three minutes. `pnpm investigate -- public` runs one file and replaces only its records. |
| `pnpm investigate:report` | Checks `.private/reports/spike-1/findings.json` and its pictures against the records of the last full run and writes a German report next to it. Refuses if anything does not match. |
| `pnpm dev:signed-in -- --fixture profile-empty` | A01 with another starting condition: `profile-populated` (default), `profile-empty`, `profile-long-content`, `profile-incomplete` |
| `pnpm dev:public` | P01 |
| `pnpm capture:sanitize -- <raw.har> <id> --page <url>` | Turns a recording into a reviewed capture |
| `pnpm capture:inspect -- .private/captures/<id>` | Lists what a capture holds and lacks (`--all` for every file) |
| `pnpm compare:reference -- <copied-page.html>` | Compares the local A01 page with markup copied from the real one. The report stays in `.private/`. |

## How it works

- **Isolation.** The launcher runs Node and Chromium inside the macOS sandbox with all connections denied, including to this machine. Before a browser starts, the process proves that two targets which answer outside the sandbox are refused inside it. Otherwise nothing opens. `sandbox-exec` is marked deprecated by Apple but works on macOS 26.6. Only `pnpm mesh` and `pnpm test:origin` open one port, which the system chooses. All other connections stay refused, and the same proof runs first.
- **Serving.** Playwright answers each request from the capture under its original `https://` address, so BA files stay byte-identical and no ordinary browser can open them by accident. There is no local server, except behind the one open port. There a proxy gives the same answers at the same addresses and passes nothing on. While it runs, other programs on this machine can reach it too.
- **Sign-in.** The fixture writes the session that BA's own login code looks for, before the page exists. The token is unsigned and worthless elsewhere.
- **Zoom.** `openSession` takes an optional `zoom`, which sets the real page zoom of the browser in a window of a given size. A smaller viewport and real zoom are recorded as different settings.
- **Investigation.** Key presses are real, and the same element keeps the same number within a session. Names, roles and states come from the browser's accessibility tree, so they do not show what a screen reader says. Records, pictures and findings stay in `.private/`. Automated rules (axe-core) only give leads for a review by hand.
- **Reset.** Every start uses a new browser profile and new fixture data. Behind the open port, every session begins at an address that resets the data, so two sessions must not overlap. Mesh runs them one after another.

Packages: `capture` (sanitize, store, inventory), `fixtures` (fictional data), `local-runtime` (isolation, routing, serving, observation). Apps define one journey each. `tools/` holds root commands that need both.

## Test with Mesh

Mesh is not published, so it is linked from a checkout. Suites and models quote the pages, so they belong in `.private/`:

```sh
mkdir -p .private/mesh/node_modules
ln -s <checkout of Mesh>/packages .private/mesh/node_modules/@ux-app-patterns
pnpm mesh -- .private/mesh/mesh.yaml
```

Each app exports a preparation. It provides the address and the proxy, and the client of a journey takes both:

```yaml
prepare:
  - id: ba
    use: "@ba-lab/signed-in-experience/preparation" # or public-experience
    options: # both optional
      fixture: profile-empty
      startUrl: https://www.arbeitsagentur.de/arbeitslos-melden/pd/lebenslauf?ursprung=profil

# in a journey
client:
  use: "@ux-app-patterns/executor-playwright/url"
  inputs:
    application: { from: ba }
```

The executor starts the browser, so the suite states its window, language and time zone. The values of the lab are in the `experience.ts` of each app. Evidence and materialisations go to `.private/reports/mesh`, including a list of the requests that found no local answer.

## Licence

The code and documents of this project are under the [MIT licence](LICENSE). It does not cover anything that belongs to the BA or to others, such as recorded files, names, texts and service addresses quoted here.
