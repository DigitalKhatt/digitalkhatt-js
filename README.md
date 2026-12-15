# digitalkhatt.js

JavaScript/TypeScript platform for DigitalKhatt—shared core libraries and UI adapters (Angular, React, React Native), including the source code of the digitalkhatt.org website, which displays [the Holy Quran](https://digitalkhatt.org/digitalmushaf) typeset using [DigitalKhatt](https://digitalkhatt.org/about).

Run `npm --prefix apps/site-angular start` from this repository to start the website locally. [Website setup](apps/site-angular/README.md)

The Angular app and the `<dk-text>` demo share the `digitalkhattwasm` bundle in `packages/wasm/assets/`. To run the standalone demo, serve this repository with `python3 -m http.server 8000` and open `http://localhost:8000/packages/webcomponent/`. To rebuild the bundle from the sibling engine and font checkouts, run `cmake --preset emscripten` and `cmake --build --preset release-emscripten` in the DigitalKhatt workspace.

The separate [`<dk-ayah>` component](packages/ayah/README.md) justifies inline and block Madina paragraphs.

When loading source fonts, the optional fourth argument to `loadDigitalKhatt`
selects the encoding of each GSUB `complex` block. For example,
`loadDigitalKhatt(assetRoot, ["madina"], onStatus, { complexFormat: 3 })`
uses the multi-pass TDFA with backlinks. Format 2 (registers) is the default.
Format 1 selects the OpenType draft for rules the compiler can encode.

[PDF.js](https://github.com/mozilla/pdf.js) has been of great help in the coding of the page viewer.

You can follow the project on Twitter at [@DigitalKhatt](https://twitter.com/DigitalKhatt)

This project is sponsored by [@tarteelAI](https://github.com/TarteelAI) [<img src="https://assets-global.website-files.com/6167e862f6dfba5084eb5554/61680717c50ec79defcdb062_logo-group.svg">](https://www.tarteel.ai/)

## License

DigitalKhatt’s application code uses the MIT License. Third-party code carries its own notices. [Application license](LICENSE) · [WebAssembly engine license](packages/wasm/LICENSE)

The bundled fonts use the SIL Open Font License 1.1. OpenType files carry the full license text in their metadata. [New Madina](packages/wasm/assets/fonts/madina/LICENSE) · [Old Madina](packages/wasm/assets/fonts/oldmadina/LICENSE) · [IndoPak](packages/wasm/assets/fonts/indopak/LICENSE)
