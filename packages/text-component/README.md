# @digitalkhatt/text-component

Use `<dk-text>` to display Quranic text in the [New Madina font](https://github.com/DigitalKhatt/madinafont) with dynamic justification.

Place part of an ayah, a full ayah, or a longer passage inline or in a separate
block. Letterforms and word spacing adjust as the available width changes.

[**Try the interactive demo**](https://digitalkhatt.org/assets/text-component/index.html)

[![Ayat al-Kursi in the Madina font with Tajweed colors, flowing between two phrases of ordinary Arabic text](https://digitalkhatt.org/assets/text-component/preview.png)](https://digitalkhatt.org/assets/text-component/index.html)

## Install the beta

```sh
npm install @digitalkhatt/text-component@beta
```

Import the component once in your browser app.

```js
import '@digitalkhatt/text-component';
```

## Add an ayah

By default, the ayah starts beside the preceding text and continues on the next line.

```html
<p dir="rtl" lang="ar">
  قال تعالى
  <dk-text>ذَٰلِكَ ٱلْكِتَٰبُ لَا رَيْبَۛ فِيهِۛ هُدࣰى لِّلْمُتَّقِينَ ۝٢</dk-text>
</p>
```

Use `block` for a separate paragraph and `tajweed` for recitation colors.
Set the font size and text color with CSS.

```html
<dk-text block tajweed lang="ar" dir="rtl" style="font-size: 32px">
  بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ ۝١
  ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَٰلَمِينَ ۝٢
</dk-text>
```

- Add `justify-last` to justify the last line too.
- Add `single-line` to keep a line together and fit it to a CSS width.

## Browser support

We tested the beta in Chrome, Firefox and WebKit on macOS, including at
narrow window widths. Testing on iPhones and Android devices is still pending.

Use plain Arabic text inside `<dk-text>`. Put links and other HTML outside
the element. The rendered letters are drawn on a canvas, so you cannot
select individual words in the drawing.

[Setup for Vite and plain HTML](https://github.com/DigitalKhatt/digitalkhatt-js/blob/main/packages/text-component/DEVELOPMENT.md#integration)
· [Report an issue](https://github.com/DigitalKhatt/digitalkhatt-js/issues)

The interactive demo and Ibn Ashour preview are available in the
[source repository](https://github.com/DigitalKhatt/digitalkhatt-js/blob/main/packages/text-component/DEVELOPMENT.md#run-the-demos-locally).
The npm package excludes both demos and the preview server.
