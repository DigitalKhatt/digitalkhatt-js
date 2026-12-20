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

You can also copy the installed package directory into a static public
directory, keeping the files together. For example, with
`node_modules/@digitalkhatt/text-component` copied to `public/dk-text`, use the
following script in place of the package import.

```html
<script type="module" src="/dk-text/main.js"></script>
```

Serve over HTTP or HTTPS from the same origin, with JavaScript modules
served as `text/javascript` and WASM as `application/wasm`. Enable Brotli
or gzip for the runtime files. The first connected element loads the
runtime. Further elements share it. The renderer uses a module worker
with OffscreenCanvas and falls back to the main thread when unavailable.

## Demo and attributes

**Compare** uses the same
text, font, dimensions and rendering options in both panels. **Highlight adjustments**
colors the selected alternate or both halves of a join. Open **Inspect line costs
and selected glyphs** to see the substitutions, axis increments, measured
advances and costs. In comparison builds, **Use the C++ reference planner**
switches the glyph panel between two implementations of the same policy.
The **Feature-based** policy uses a different cost scale. Add `?policy=experimental` to the demo URL to open it with this policy selected in a comparison build.

| Attribute | Behavior |
|---|---|
| `policy="glyph"` | Default. Match the current Madina glyphs and choose at most one new action per word. |
| `planner="hybrid"` | Default glyph planner. JavaScript chooses edits and breaks. C++ measures batches and draws the result. |
| `planner="cpp"` | Reference C++ implementation of the glyph policy. Requires the comparison build. |
| `policy="experimental"` | **Feature-based** combines Knuth–Plass line breaking with per-character OpenType features. It can make several changes in one word. |
| `block` | Use the full content width for every line. Inline mode reserves space for preceding prose on the first row. |
| `justify-last` | Fit the final line too. Otherwise following prose can continue beside it. |
| `single-line` | Treat the entire text as one justified block at its CSS width. Uses the default hybrid glyph planner. |
| `spaces-first` | Reserve up to 150 extra font units per gap before considering glyph changes. |
| `tajweed` | Apply Tajweed across the selected lines. |
| `highlight-justification` | Override Tajweed on selected bases using `--dk-justification-color` (default `#e00080`). |

Existing `<dk-ayah>` markup also works with this package. To migrate a
fixed-width example from the original `<dk-text>` demo, use
`<dk-text block justify-last style="width:700px">` to fit the final line to
the requested width, or `<dk-text single-line style="width:700px">` to forbid breaks. The current planners use the attributes in the table
above. The old `just` and `expansion` switches no longer apply.

The component handles a single plain-text paragraph in horizontal flow.
It collapses ASCII layout whitespace and preserves CGJs and marks. It assumes
a constant continuation width. A group too wide for the remaining space starts
on the next row. A single unfillable word keeps its natural width. The canvas
scales down when an indivisible group is wider than the full row.

For a prescribed line, `single-line` skips the break search. It measures the
whole line and applies the same glyph costs and spacing limits. If the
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
In glyph mode, `line.changes` records the rule, zero-based word and joining
subword, step, gain, cost and both glyph edits for a join. Clusters are
line-relative UTF-16 offsets.

## Configure the glyph policy

The default rules are data in [madina-policy.js](madina-policy.js). You can
also pass a plain object, including one loaded from JSON, before connecting
the first element. For a page with existing `<dk-text>` markup, configure
the renderer before importing the module that registers the element.

```js
import { configureGlyphPolicy, madina } from '@digitalkhatt/text-component/policy';

configureGlyphPolicy({
  ...madina,
  spaceWeight: 5,
  rules: madina.rules.map(rule => rule.id === 'final-meem'
    ? { ...rule, steps: [0.5, 1, 1.5], cost: [0.3, 0.55, 0.18] }
    : rule),
});
await import('@digitalkhatt/text-component');
```

The worker and local fallback use the same configuration. All elements
share a snapshot of the policy and reuse the same planner for each mode. Configuration after the
renderer starts throws. To use the default configuration, just import
`@digitalkhatt/text-component`. No WebAssembly rebuild is needed to change the data.

Each rule has an `id`, one or two lists of glyph names in `match`, a list of
axis `steps`, and three `cost` coefficients. The optional `replace` object
maps the first glyph to a substitution. The default for an alternate appends
`.expa`. A join keeps both glyph names unless `replace` specifies a substitution.
It adds the step on the first left axis and `step × ratio` on the second right axis. The default ratio is 1.
Units and spacing allowance must be positive. Costs, steps, ratios and weights
must be finite and nonnegative. An empty rule list permits spacing alone.

The glyph planners search up to `maxShrink` beyond the measure (default
Madina policy 0.04). Setting it to 0 or omitting it disables contraction.
Rules marked `shrink: true` use the listed steps as positive magnitudes
and apply negative axis deltas, retaining the original glyph names unless
`replace` specifies a substitution. The first matching rule in each direction
owns the site. Contraction and expansion never compete on the same line.
The shaper rejects edits beyond either end of a glyph's axis range.

`maxExtraSpace` caps additional advance per gap. The Madina default is 300
font units (0.3 em). Omit it for an uncapped custom policy. If a line cannot
be filled within this limit, the planner prefers another break. A remaining
unfillable line keeps its natural advance and has `fallback: true`.

## How the planner works

The default weights are provisional. The first matching rule at
a base selects a one-slot alternate or a two-slot connection. The policy
leaves unlisted contextual forms intact. It reads joining forms from the
shaped glyph names and skips marks. The shaper checks the expected glyphs
after GSUB, adds width parameters within Madina's limits and runs GPOS
with the changed outlines.

For absolute width change `L` in nuqtas (123.2 font units each), an action costs
`opening + linear × L + quadratic × L² + context`. The context charge is
2 per already extended base in the same joining subword and 0.6 elsewhere
in that word. These are pre-existing font adjustments. The solver may add
only one action across the word's subwords. The alternate's first step
includes the width gained from substitution alone.

For a contraction, `change.kind` is `shrink`, `gain` and `step` are negative,
and `length` and `cost` stay nonnegative. A wider candidate must fit after
the selected changes are shaped together. Small excess reductions go back
into the word spaces. Multiword candidates that still overflow are discarded.

[opportunities.js](opportunities.js) compares whole-word choices with
leaving the word untouched. For each reachable gain it keeps the cheapest
combination. Remaining width `R` across `n` spaces costs
`4 × n × (R / (150 × n))³`. A line without spaces needs an exact fit.
[paragraph.js](paragraph.js) checks the combined advance with full-line
positioning and adds `1.5 × stretch² / measure`, using total stretch in
nuqtas and available width in ems. The paragraph search minimizes the
number of fallback lines first, then the sum of line costs.

The hybrid search initially charges only the stretch cost for each possible
line. It selects the cheapest paragraph, fits any unmeasured lines on that
path and repeats the search for the affected prefixes. Glyph and spacing
costs are nonnegative. A failed fit adds a fallback, so the initial estimate
is always a lower bound. Once the selected path is fully measured, no
remaining estimate can beat it. If spacing alone costs no more than the
cheapest opening cost, the planner can skip glyph trials for that line.

### From glyph edits to a shaped line

[shaper.cpp](shaper.cpp) uses the same live Madina font for trials, full-line
checks and canvas output. The JavaScript planner sends legal prefix ends in
batches of up to 16, stopping at the first overflow. The shaper sums
advances from a single run at safe cluster boundaries. When a boundary
is missing or HarfBuzz marks it unsafe to break, the shaper measures the
isolated prefix. The planner reads the bases from the complete candidate
line and sends all sites and steps for each uncached word in one batch
with its neighbouring text. Each trial is shaped independently. A negative
advance indicates an unavailable edit.

Prefix measurements, base inspection and individual trials omit Madina's
`mark` and `mkmk` attachments, which affect ink placement. Substitution,
cursive positioning and kerning remain active. The combined edit check and
canvas rendering use full positioning.

For each selected line, `shape()` starts with the original RTL UTF-16 text.
DigitalKhatt’s HarfBuzz callback `hb_buffer_set_post_gsub_func` runs after
substitution and before advance calculation and GPOS. `Changes::apply()`
looks up each glyph by cluster and expected glyph ID. It checks the target
form and axis limits, changes the glyph ID if necessary and adds the axis
deltas to the existing parameters. `OtLayout::setGlyphParameters` stores
the glyph instance for the font's advance and positioning callbacks. GSUB
does not run again on the edited glyphs.

The planner rechecks the selected edits together and handles any change
from the sum of the individual gains. `drawLine()` repeats the shape with
the accepted edits, distributes the remaining integer advance across
spaces and draws the parameterized outlines with the resulting offsets.
The inspected shaped advance is `line.width - line.extraSpace`.

Each planner caches 2,048 natural advances, 1,024 word contexts and 512
fully positioned advances. The hybrid planner caches 256 lines referencing
shared word choices. The C++ reference keeps 128 lines. The positioned cache uses
the complete line and all edits, including both axis deltas. Spacing,
feasibility and breaks are recomputed for every new measure.

The canvas renderer reuses a `Path2D` for each neutral glyph. Temporary
width variants stay in Madina's existing cache until the end of the render
that reaches 32 draws or 8,192 glyph edits including trials. Disconnected
elements release their canvases and plans.

## Package development

From `packages/text-component` in the JavaScript repository, run `npm start` for
the demo, `npm test` for the planner and package tests, and `npm pack`
to create a shareable archive. The checked-in runtime is ready to pack.
The package is configured for the `beta` distribution tag.

### Rebuild the runtime

The reference [C++20 library](glyphtex/include/glyphtex/planner.h) builds on its own
with the standard library. Implement `glyphtex::Shaper` for a stable shaping
context, construct `glyphtex::Planner(shaper, policy)` and call
`plan(text, firstWidth, lineWidth, justifyLast, spacesFirst)`. The input
is UTF-16 with U+0020 separators. Offsets refer to the supplied text. Supply
widths in font units at 1,000 units per em. Create a new planner to change
the font or policy. The library has no browser or DigitalKhatt dependency.

```sh
src=digitalkhatt-js/packages/text-component/glyphtex
out=tools/font_validation/output/ayah/glyphtex
cmake -S "$src" -B "$out" -DCMAKE_BUILD_TYPE=Release
cmake --build "$out"
ctest --test-dir "$out" --output-on-failure
```

From the DigitalKhatt workspace with the engine and Madina checkouts run

```sh
cmake --preset emscripten-ayah
cmake --build --preset release-dkayah-npm
```

The npm preset sets `DKAYAH_STANDALONE=ON` and compiles the engine and
Madina with `-Oz -flto` in a separate build directory. Madina's factory
is statically linked into `dkayahwasm.wasm`. This build disables HarfBuzz
outline drawing, embedded color fonts and Apple Advanced Typography.
The component draws Madina outlines and applies Tajweed colors on canvas.
The shared Mushaf build retains its own HarfBuzz configuration and plugins.

Release builds with this preset use Terser to minify the JavaScript loader
before computing the asset version. CMake looks for Terser in Emscripten's
`node_modules/.bin` and on the host PATH. Set `-DDKAYAH_TERSER=/path/to/terser`
to select a different installation. The four runtime downloads are the
manifest, JavaScript loader, WASM module and packed font data.

The default project is `madinafont/madina.mp`. Set `DKAYAH_FONT_PROJECT`
to select another Madina source snapshot. If that directory contains
`madina.cpp`, the build links its matching plugin. The packed font sources
for beta.1 come from Madina revision `8e0e086` on `assisted-positioning`.
The optional [comparison](comparison/)
code keeps the previous pass order, cost model and paragraph search.
Use `-DDKAYAH_COMPARE=OFF` and rebuild to exclude both the C++ reference
planner and the Experimental implementation. The demo hides the comparison
controls for that build. The hybrid planner still uses the live Madina shaper.

The browser's `policy="experimental"` calls the comparison code in this
package. It shares width measurement helpers with the engine. Retiring
the native Mushaf `JustType::Experimental` entry leaves this separate
paragraph implementation in the module. For a smaller distribution, build
with `DKAYAH_COMPARE=OFF` and keep a comparison build for development.

Serve the JavaScript modules and the complete `assets/` folder together,
including the licenses. The worker loads the Madina-only WebAssembly module.
Browsers without worker support use the local renderer. Restart the preview
server after rebuilding because it compresses a snapshot at startup.
Open the [layout tests](http://127.0.0.1:8140/packages/text-component/tests/paragraph.html),
[multiple inline tests](http://127.0.0.1:8140/packages/text-component/tests/multiple.html),
[single-line tests](http://127.0.0.1:8140/packages/text-component/tests/single-line.html),
[52 px width sweep](http://127.0.0.1:8140/packages/text-component/tests/widths.html),
[configuration tests](http://127.0.0.1:8140/packages/text-component/tests/policy.html),
[measurement tests](http://127.0.0.1:8140/packages/text-component/tests/measurements.html)
and [loading tests](http://127.0.0.1:8140/packages/text-component/tests/loading.html)
in a browser.
