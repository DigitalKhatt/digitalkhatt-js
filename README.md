# digitalkhatt.js

JavaScript/TypeScript platform for DigitalKhatt—shared core libraries and UI adapters (Angular, React, React Native), including the source code of the digitalkhatt.org website, which displays [the Holy Quran](https://digitalkhatt.org/digitalmushaf) typeset using [DigitalKhatt](https://digitalkhatt.org/about).

## Try the Madina text component

Use [`<dk-text>`](packages/text-component/README.md) for an ayah in a sentence or a separate paragraph.

- Run `npm --prefix packages/text-component start` to [try inline and block text](http://127.0.0.1:8140/packages/text-component/).
- Run `npm --prefix apps/site-angular start` to [read the 604-page Mushaf](http://localhost:4200/text/newmadina). Open **Format** to switch between the original lines and reflowing text. [Website setup](apps/site-angular/README.md)

[PDF.js](https://github.com/mozilla/pdf.js) has been of great help in the coding of the page viewer.

You can follow the project on Twitter at [@DigitalKhatt](https://twitter.com/DigitalKhatt)

This project is sponsored by [@tarteelAI](https://github.com/TarteelAI) [<img src="https://assets-global.website-files.com/6167e862f6dfba5084eb5554/61680717c50ec79defcdb062_logo-group.svg">](https://www.tarteel.ai/)

## License

DigitalKhatt’s application code uses the MIT License. Third-party code carries its own notices. [Application license](LICENSE) · [WebAssembly engine license](packages/wasm/LICENSE)

The bundled fonts use the SIL Open Font License 1.1. OpenType files carry the full license text in their metadata. [New Madina](packages/wasm/assets/fonts/madina/LICENSE) · [Old Madina](packages/wasm/assets/fonts/oldmadina/LICENSE) · [IndoPak](packages/wasm/assets/fonts/indopak/LICENSE)
