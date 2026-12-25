# DigitalKhatt

This project was generated with [Angular CLI](https://github.com/angular/angular-cli) version 6.0.0.

## Development server

From `apps/site-angular`, run `npm start` and open `http://localhost:4200/`. The app reloads when source files change.

## New Madina text reader

The [New Madina text reader](http://localhost:4200/text/newmadina) uses `<dk-text>` and shares the controls of the [WASM reader](http://localhost:4200/wasm/newmadina). Use **Switch Mushaf** to compare the two on the same page.

Select **Original V4** or **Optimized** in the toolbar to compare the same page
at the current zoom and font size. Try [page 3 in V4](http://localhost:4200/text/newmadina?page=3&layout=v4)
and [page 3 optimized](http://localhost:4200/text/newmadina?page=3&layout=optimized).
The reader defaults to Optimized. Some page boundaries differ between layouts.

**Format → Use fixed line breaks** is on by default. Each line is justified to its assigned width, including the shorter lines on the [opening](http://localhost:4200/text/newmadina?page=1) and [closing](http://localhost:4200/text/newmadina?page=604) pages. Turn it off to [reflow the text](http://localhost:4200/text/newmadina?page=3&lines=reflow) within each page. Headings and separate basmalas remain centered. **Highlight adjustments** shows the letters changed by the glyph policy.

## Mushaf text and layouts

Every reader assembles lines from a generated `corpus.json` and a layout in
`src/app/services/<font>/`. The native exporter transforms database words once,
preserving CGJs and supplying the headings and basmalas. New Madina shares one
corpus across V2, V4, the optimized layout and the Ibn Ashour demo.

| Font | Database column | Layout source | Layout file | Pages | Text width (font units) |
| --- | --- | --- | --- | ---: | ---: |
| Old Madina | `dk_v1` | `qpc_v1_layout` | `oldmadina/v1.json` | 604 | 16,400 |
| New Madina | `dk_v2` | `qpc_v2_layout` | `madina/v2.json` | 604 | 16,200 |
| New Madina | `dk_v2` | `qpc_v4_layout` | `madina/v4.json` | 604 | 16,400 |
| New Madina | `dk_v2` | Optimizer run | `madina/optimized.json` | 604 | 16,400 |
| IndoPak | `dk_indopak` | `indopak_15_lines_layout` | `indopak/original.json` | 610 | 16,400 |

The WASM, OpenType and HarfBuzz readers use the original V1, V2 and IndoPak
layouts. The `<dk-text>` reader loads either V4 or Optimized on demand.
The SQLite tables provide the original word ranges and alignment flags.
`scripts/original-layouts.json` supplies page geometry, opening gaps and
short-line ratios. Targets are rounded to the nearest font unit.

### Rebuild Madina after a font change

From the DigitalKhatt workspace root, run `python3 tools/optimize_layouts --pages`.
This builds the native proof with the saved `madina-web.json` settings, rebuilds
the matching `<dk-text>` runtime, generates the V4 and optimized layouts and
builds the local Pages site. Omit `--pages` to skip the site build.

To export just the comparison layouts from a portable snapshot, use Python 3.10+
and the SQLite file alone. The file includes the native text, geometry, target
widths, baselines, constraints and font fingerprint.

```sh
python3 digitalkhatt-js/apps/site-angular/scripts/generate-layout.py /path/to/layout.sqlite
node digitalkhatt-js/apps/site-angular/scripts/check-layout.mjs
```

Use `--name alternate` to keep the optimized candidate in `alternate.json`.
Use `--output DIRECTORY` to stage a separate export. The site builds verify
the Madina comparison layouts against the font fingerprint in
`packages/text-component/assets/runtime.json`. Regenerate older databases
without embedded metadata with the optimizer.

### Refresh text with existing layouts

From the full DigitalKhatt workspace, run
`python3 tools/optimize_layouts --refresh-corpus --dry-run` to preview Madina
corrections. Omit `--dry-run` to apply them. Use `--font all` for all editions.

From a standalone `digitalkhatt-js` checkout, run this from `apps/site-angular`
with Python 3.10+, the source database and the native text exporter.

```sh
python3 scripts/refresh-corpus.py --database /path/to/quran-data.sqlite \
  --exporter /path/to/digitalkhatt_generate_quran_text \
  --font madina --dry-run --report /tmp/madina-review.json
```

Omit `--dry-run` and choose a fresh report filename to apply the corrections.
The report lists changed tokens and the affected pages and lines in each
layout. Refresh keeps existing word ranges, widths and baseline adjustments.
Check the affected pages for clearance. If reviewed Ibn Ashour quotations
change, the Pages build requires a fresh review of their exact text.

The `structureFingerprint` identifies the ordered global word IDs, surahs,
ayahs, word numbers and verse-marker flags independently of spelling.
A change to that mapping requires fresh layouts. The web scripts use the
Python standard library and the supplied exporter. The native proof and
WASM builds use the same font fingerprint helper from
`libdigitalkhatt/tools/font_sources.py`.

### Regenerate original editions after structural changes

From the DigitalKhatt workspace root, use Python 3.10 or later and the native
exporter. Building the site only requires the checked-in JSON files.

```sh
cmake --build build/vscode-nmc --config Release --target digitalkhatt_generate_quran_text
generator=digitalkhatt-js/apps/site-angular/scripts/generate-layout.py
database=visualmetafont/src/Resources/quran-data.sqlite
exporter=build/vscode-nmc/libdigitalkhatt/tools/Release/digitalkhatt_generate_quran_text

# Original layouts
for font in oldmadina madina indopak; do
  python3 "$generator" --font "$font" --database "$database" --exporter "$exporter"
done

# Regenerate the Madina comparison with the same source words
python3 "$generator" /path/to/layout.sqlite --database "$database"
node digitalkhatt-js/apps/site-angular/scripts/check-layout.mjs
```

When a corpus changes, stage all its layouts together with the same `--output`
directory for that font before replacing the previous files. The optional
`--database` argument verifies the snapshot's Madina word IDs and text.

### Layout rows

A page contains rows of the form
`[firstWord, lastWord, width?, gapBefore?, spacingChange?]`.
Word numbers are one-based and inclusive. For structural rows the first two
fields are `"surah_name"` or `"basmallah"` and the surah number. Widths and
spacing use font units. Zero width selects full width for ayah lines and
natural centered text for headings. The fourth field preserves permanent
gaps such as the opening spread. The fifth is a signed adjustment to the
preceding interval, applied only in the fixed layout at 100% font size.
The browser handles collisions independently after reflow or font-size changes.

## OpenType reader

Open `/ot` and select New Madina, Old Madina, or IndoPak in the Mushaf menu.
The reader uses browser shaping with the WOFF2 fonts and exposes
the full 400–700 weight range. It shares the edition menu, Surah sidebar and
page navigation with the WASM reader.

The reader uses the three WOFF2 files in `src/assets/fonts/opentype/`.
Run `npm run update:fonts` from `apps/site-angular` to download and verify
those files from the latest Typesetting release. Production builds add a
content hash to their URLs through the `@font-face` rules in `styles.scss`.
The About page links to GitHub’s Latest release for the TTF and WOFF2 downloads.

The native and HarfBuzz justification demos use their own font assets.

## Code scaffolding

Run `ng generate component component-name` to generate a new component. You can also use `ng generate directive|pipe|service|class|guard|interface|enum|module`.

## Build

Run `npm run build` to build the project. The build artifacts will be stored in the `dist/` directory. Use `npm run build -- --configuration production` to select the production configuration explicitly.

## Running unit tests

Run `ng test` to execute the unit tests via [Karma](https://karma-runner.github.io).

## Running end-to-end tests

Run `ng e2e` to execute the end-to-end tests via [Protractor](http://www.protractortest.org/).

## Further help

To get more help on the Angular CLI use `ng help` or go check out the [Angular CLI README](https://github.com/angular/angular-cli/blob/master/README.md).

## Source font loading

The Angular app uses the `digitalkhattwasm` bundle in `packages/wasm/assets/`. It links New Madina, Old Madina and IndoPak into one module and loads their sources from one data file.
Follow the [rebuild instructions](../../README.md#rebuild-the-webassembly-runtimes) and use the `release-emscripten` build preset from the root of `digitalkhatt-js` to update just this bundle.

When loading source fonts, the optional fourth argument to `loadDigitalKhatt`
selects the encoding of each GSUB `complex` block. For example,
`loadDigitalKhatt(assetRoot, ["madina"], onStatus, { complexFormat: 3 })`
uses the multi-pass TDFA with backlinks. Format 2 (registers) is the default.
Format 1 selects the OpenType draft for rules the compiler can encode.
