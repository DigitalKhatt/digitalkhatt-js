# digitalkhatt.js

JavaScript/TypeScript platform for DigitalKhatt—shared core libraries and UI adapters (Angular, React, React Native), including the source code of the digitalkhatt.org website, which displays [the Holy Quran](https://digitalkhatt.org/digitalmushaf) typeset using [DigitalKhatt](https://digitalkhatt.org/about).

## Text component

Use `<dk-text>` to display Quranic text in the [New Madina font](https://github.com/DigitalKhatt/madinafont) with dynamic justification.

Try the [live previews on GitHub Pages](https://digitalkhatt.github.io/digitalkhatt-js/) while the component is in beta.

- [Interactive demo](https://digitalkhatt.github.io/digitalkhatt-js/demo/) — adjust the width, font size and justification.
- [Ibn Ashour’s commentary](https://digitalkhatt.github.io/digitalkhatt-js/tafsir/) — read Al-Baqarah 2:254–256 with inline Quranic quotations.
- [Madina Mushaf](https://digitalkhatt.github.io/digitalkhatt-js/mushaf/) — compare Original V4 and Optimized line breaks or reflow each page.

See the [package README](packages/text-component/README.md) for installation and examples,
or [run the demos locally](packages/text-component/DEVELOPMENT.md#run-the-demos-locally).

## Rebuild the WebAssembly runtimes

The demos and Angular app include prebuilt assets. To rebuild them, install Git,
CMake 3.24+, Ninja, Python 3.10+, Bison 3, Flex and Emscripten. Put `em-config`
on your PATH. The build looks for Terser in Emscripten’s `node_modules/.bin`
and on PATH. You can also pass `-DDK_WEB_TERSER=/path/to/terser` when configuring.

Clone the three public projects side by side. The engine includes HarfBuzz as a submodule.

```sh
git clone --recurse-submodules https://github.com/DigitalKhatt/libdigitalkhatt.git
git clone https://github.com/DigitalKhatt/madinafont.git
git clone https://github.com/DigitalKhatt/digitalkhatt-js.git
cd digitalkhatt-js
```

To build only the Madina text component, run

```sh
cmake --preset emscripten-ayah
cmake --build --preset release-dkayah-npm
```

To build both runtimes and test the generated assets with Node.js 22.18+, run

```sh
cmake --preset emscripten
cmake --build --preset release-web
node --test tools/test-wasm.mjs
```

For Angular alone, replace `release-web` with `release-emscripten`.
The first configure downloads engine dependencies. Angular also needs
[Old Madina](https://github.com/DigitalKhatt/oldmadinafont) and
[IndoPak](https://github.com/DigitalKhatt/indopakfont). CMake fetches the
[specified revisions](packages/wasm/CMakeLists.txt) automatically. To use local
copies, set `FETCHCONTENT_SOURCE_DIR_OLDMADINAFONT` and
`FETCHCONTENT_SOURCE_DIR_INDOPAKFONT` to their absolute paths when configuring.

The engine provides the [Mushaf bindings and shared build settings](https://github.com/DigitalKhatt/libdigitalkhatt/tree/master/wasm).
This repository selects the fonts, builds the [smaller text bindings](packages/text-component/core/shaper.cpp)
and writes both bundles directly to `packages/wasm/assets/` and
`packages/text-component/assets/`. The build updates local files only.

## Acknowledgments

[PDF.js](https://github.com/mozilla/pdf.js) has been of great help in the coding of the page viewer.

You can follow the project on Twitter at [@DigitalKhatt](https://twitter.com/DigitalKhatt)

This project is sponsored by [@tarteelAI](https://github.com/TarteelAI) [<img src="https://assets-global.website-files.com/6167e862f6dfba5084eb5554/61680717c50ec79defcdb062_logo-group.svg">](https://www.tarteel.ai/)
