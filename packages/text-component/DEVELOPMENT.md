# Developing the Madina text component

[User guide](README.md)

## Integration

### Vite

In `vite.config.js`, exclude this package from development dependency
prebundling. This keeps the worker and runtime URLs relative to their
modules. Vite copies and versions the assets in production builds.

```js
export default {
  optimizeDeps: { exclude: ['@digitalkhatt/text-component'] },
};
```

### Plain HTML and other bundlers

For a static site, copy `main.js`, `core/`, `assets/` and `LICENSE` from the
installed package to `public/dk-text/`. Keep the directory structure and
include `policy.js` if you configure the line costs separately. Load the
component with the following script.

```html
<script type="module" src="/dk-text/main.js"></script>
```

Serve over HTTP or HTTPS from the same origin, with JavaScript modules
served as `text/javascript` and WASM as `application/wasm`. Enable Brotli
or gzip for the runtime files. The first connected element loads the
runtime. Further elements share it. The renderer uses a module worker
with OffscreenCanvas and falls back to the main thread when unavailable.

## Demo and attributes

The only rendering policy is Madina’s declarative policy. In the demo,
**Inspect line costs and spacing** shows how each break was scored.
The component applies the font’s declared stretch stages and its named
`standard` shrink policy. The font currently calls its stretch recipe
`experimental`. The old Experimental paragraph planner and the glyph-cost
planners are inactive. Their prototypes are kept outside the npm package.

| Attribute | Behavior |
|---|---|
| `block` | Use the full content width on every row. Inline mode measures the room after preceding prose. |
| `justify-last` | Fit the last line too. Otherwise it can end naturally beside following prose. |
| `single-line` | Keep the supplied line intact at its CSS width. |
| `tajweed` | Apply recitation colors across the selected lines. |
| `highlight-justification` | Color changed bases with `--dk-justification-color` (default `#e00080`). |

The `<dk-ayah>` alias still works. The old `policy`, `planner` and
`spaces-first` attributes no longer select a separate fitting mode.

The component handles a single plain-text paragraph in horizontal flow.
It collapses ASCII layout whitespace and preserves CGJs and marks. It assumes
a constant continuation width. A group too wide for the remaining space starts
on the next row. A single unfillable word keeps its natural width. The canvas
scales down when an indivisible group is wider than the full row.

In a paragraph with `text-align: justify`, inline quotations can share some
of the extra space the browser puts between prose words. Once all quotations
have wrapped, the component measures the spaces on each shared row and
refits only natural endings with the Madina policy. The default share is
70%, divided in proportion to the quotations’ natural widths. Each ending
can grow by at most 20%. A fit that needs horizontal scaling, exceeds
0.26 em between Quranic words or changes the detected wrapping is discarded.
Earlier lines keep their breaks. This pass does not affect block,
`justify-last` or prescribed lines.

Set `--dk-justify-share` on the containing paragraph to a number from 0 to 1.
Use `0` to leave all extra space to CSS. When changing an inherited setting
on a distant ancestor, call `drawText()` to refresh the paragraph.

For a prescribed line, `single-line` sends the text and target width directly
to the Madina justifier. It skips separate natural-width measurement,
break search and scoring. The line and paragraph costs and all their
components are zero. The component applies
the same font policy and spacing limit to the whole line. If the
permitted edits cannot reach the target, it keeps the closest adjustment
and scales only the horizontal axis. The displayed advance in font units
is `line.renderedWidth * line.scaleX`. A value of 1 for `line.scaleX` means
that the glyphs and spaces reached the requested width on their own.

If you place separate components on a fixed baseline grid, call
`lower.extraLeadingAfter(upper)` after both have drawn. It returns the
extra vertical space in CSS pixels needed to keep their ink apart. Measure
all neighboring pairs before adding that space between rows.

Multiple inline components can share a paragraph. Rendering is ordered within
each containing block so the next component measures the actual preceding
canvases. Each component optimizes its own text. It cannot change a line
break already chosen by the surrounding HTML or an earlier component.

Use `await element.drawText()` after external layout changes. The `dk-layout`
event and `element.layout` expose the chosen lines. Each line has a half-open
UTF-16 range in the collapsed text and widths in font units (1,000 per em).
The public policy identifier is `standard`. A line reports its unscaled fitted
width, final horizontal scale when applied, and the three parts of its break
cost. Reflow also reports `naturalWidth`. Fixed lines omit this field.
Only `highlight-justification` requests the comparison with the original
glyphs and includes the adjusted base count in `line.applied`.

## Configure line costs

The planner uses a nonnegative cost per candidate. A natural last line
costs zero unless `justify-last` is set. For a fitted line the cost is the sum
of the following terms, with all widths measured in font units.

Let `N` be the natural width, `T` the target (`line.capacity`) and `F` the
advance returned by the font before horizontal scaling (`line.width`).
For an inline first line, `T` is the space available after the prefix.

- **Fit** charges `((F - N) / (rate * T))²`. The rate is 0.30 for actual
  stretching and 0.06 for actual shrinking. The change in advance includes
  spaces. If the font cannot change the advance, this term is zero.
- **Spacing** adds `(max(0, line.spaceWidth - 160) / 65)³` for wide gaps.
- **Residual** adds `((F - T) / (0.015 * T))²`. A remaining error of 1.5%
  of the target costs one unit. This also covers underfilled lines that
  cannot be scaled to fill the row.

The planner requests only the target fit. Two lines with the same natural
width, target, fitted width and average space advance have the same cost,
regardless of how much farther the font could stretch or shrink them.

These defaults are tuning parameters. They do not charge for glyphs or
kashidas. Adjust them before connecting the first component.

```js
import { configureLineCosts } from '@digitalkhatt/text-component/policy';
configureLineCosts({ stretch: 0.30, shrink: 0.06, space: 160, spaceExcess: 65, scale: 0.015 });
await import('@digitalkhatt/text-component');
```

## How the planner works

[The JavaScript planner](core/paragraph.js) groups the text at spaces while keeping
ayah and sajda signs attached. On the first width cache miss it shapes the
paragraph once and reuses advances between safe HarfBuzz cluster boundaries.
At an unsafe end it reshapes the tail from the last safe word start.
At an unsafe start it measures a separate batch of prefixes. The planner
considers lines up to 12% wider than the target so the font can shrink them.
It always considers the first indivisible group.

The lazy Knuth–Plass search starts each candidate with a lower bound.
For a relative gap `g = (T - N) / T`, the best possible split between
adjustment and residual costs `g² / (rate² + scale²)`. This is the minimum
of `(a / rate)² + ((g - a) / scale)²` over relative adjustments `a` in
the direction of the gap. Adjustments in the other direction increase
the residual, and spacing can only add cost.

The planner fits the highest-cost unmeasured line on the cheapest path
at its actual target width. When the score increases, it revisits the
affected prefixes. The search prefers fewer fallback lines before comparing
total costs and stops when the winning path is fully measured.

The shaper uses the engine’s declarative justifier with XScale, inherited
stretch, named standard shrinking and legacy shrinking off. It keeps the
component’s 300-unit limit on extra space per gap. For flowing text the
planner allows up to 6% residual compression and up to 3% residual expansion
on multiword rows. An unavoidable oversized word can still scale down to fit.
Prescribed rows always fill their requested width. The final canvas draws
the positioned outlines from the same fit used for scoring.

JavaScript caches 2,048 natural widths and 512 fits by text and target
width. The WASM
module keeps up to 96 positioned lines and clears temporary glyph variants
every 128 new fits. It reuses neutral paths across font sizes.

## Package development

### Run the demos locally

From the root of a `digitalkhatt-js` checkout, run

```sh
cd packages/text-component
npm start
```

Open the [interactive demo](http://127.0.0.1:8140/packages/text-component/)
or the [Ibn Ashour preview](http://127.0.0.1:8140/packages/text-component/tafsir.html).
The preview fetches the commentary from tafsir.app and imports the Madina
text from the repository. Use a Node.js version that can load TypeScript
directly, such as Node.js 24.

The npm archive excludes both demos, their preview image and the local server.

### Source layout

- `main.js` and `policy.js` are the public entry points with matching type declarations.
- `core/` contains the component, planner, renderer, worker and C++ shaper.
- `assets/` holds the generated runtime, Madina data and notices.
- `demo/` contains the interactive example, its preview image and the Ibn Ashour example.
- `serve.mjs` starts the preview server in `demo/`, which mounts the demo files beside `main.js` to match the Angular site.

### Check the beta before release

Run `npm test` and `npm pack` in this directory. The checked-in runtime is
ready to pack. Install the archive in a clean app, import
`@digitalkhatt/text-component` and confirm that `<dk-text>` renders.
In the repository demo, check the inline example at 469 and 621 px with
the font size set to 52 px, then switch to block mode and toggle Tajweed.

### GitHub Pages previews

[GitHub Actions](../../.github/workflows/pages.yml) builds the
[preview site](https://digitalkhatt.github.io/digitalkhatt-js/) on pushes to `main` that change the component,
Angular app or workflow. You can also run it manually from `main`. The
workflow has no npm publishing step.

In `apps/site-angular`, run `npm ci --legacy-peer-deps` and `npm run build:pages` with Node.js
22.18 or newer. Serve `dist/pages/` over HTTP. The three examples share the
runtime in `mushaf/assets/text-component/`. The reader accepts links such as
[`?page=511&lines=reflow`](https://digitalkhatt.github.io/digitalkhatt-js/mushaf/?page=511&lines=reflow).

The build fetches only the approved commentaries on 2:254–256 from
tafsir.app. It checks the source and Madina word ranges against the
reviewed digests in [tafsir-madina.mjs](demo/tafsir-madina.mjs) before
writing static JSON. If verification fails, review the affected quotations
before updating their references. A failed build leaves the last deployment in place.

### Rebuild the runtime

Follow the [build prerequisites and checkout instructions](../../README.md#rebuild-the-webassembly-runtimes). From the root of `digitalkhatt-js`, run

```sh
cmake --preset emscripten-ayah
cmake --build --preset release-dkayah-npm
```

The npm preset sets `DKAYAH_STANDALONE=ON` and compiles the engine and
Madina with `-Oz -flto` in a separate build directory. Madina's factory
is statically linked into `dkayahwasm.wasm`. This build disables HarfBuzz
outline drawing, embedded color fonts and Apple Advanced Typography.
The component draws Madina outlines and applies Tajweed colors on canvas.
The Angular reader uses the same HarfBuzz configuration and links all three fonts.

Release builds with this preset use Terser to minify the JavaScript loader
before computing the asset version. CMake looks for Terser in Emscripten's
`node_modules/.bin` and on the host PATH. Set `-DDK_WEB_TERSER=/path/to/terser`
to select a different installation. The four runtime downloads are the
manifest, JavaScript loader, WASM module and packed font data.

The default project is `madinafont/madina.mp`. Set `DKAYAH_FONT_PROJECT`
to select another Madina source snapshot. If that directory contains
`madina.cpp`, the build links its matching plugin. The pack includes the
font’s feature files, including `justification-policy.fea`. Rebuild whenever
the font, engine or policy changes.

Serve the JavaScript modules and the complete `assets/` folder together,
including the licenses. The worker loads the Madina-only WebAssembly module.
Browsers without worker support use the local renderer. Restart the preview
server after rebuilding because it compresses a snapshot at startup.
Open the [layout tests](http://127.0.0.1:8140/packages/text-component/tests/paragraph.html),
[multiple inline tests](http://127.0.0.1:8140/packages/text-component/tests/multiple.html),
[CSS justification tests](http://127.0.0.1:8140/packages/text-component/tests/inline-justify.html),
[single-line tests](http://127.0.0.1:8140/packages/text-component/tests/single-line.html),
[52 px width sweep](http://127.0.0.1:8140/packages/text-component/tests/widths.html),
[configuration tests](http://127.0.0.1:8140/packages/text-component/tests/policy.html),
[measurement tests](http://127.0.0.1:8140/packages/text-component/tests/measurements.html)
and [loading tests](http://127.0.0.1:8140/packages/text-component/tests/loading.html)
in a browser.
