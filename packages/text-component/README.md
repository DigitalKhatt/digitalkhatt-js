# @digitalkhatt/text-component

Use `<dk-text>` to display an ayah in the Madina font. It fits the text
to the available width and adjusts when you resize the page.

## Try the beta

Once published, install the beta with npm.

```sh
npm install @digitalkhatt/text-component@beta
```

Before publication, install the local file with
`npm install ./digitalkhatt-text-component-0.1.0-beta.1.tgz`.

To try the [interactive demo](http://127.0.0.1:8140/packages/text-component/),
run `npx dk-text-demo 8140` with Node.js 22 or newer.

## Use it on a page

Import the component once in your browser app.

```js
import '@digitalkhatt/text-component';
```

Place an ayah alongside ordinary text.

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

Add `justify-last` to fit the last line too. Leave it off to let the next
words continue beside the ayah. For short lines, the component leaves
some room at the end to keep the spaces between words readable.

Use `single-line` to keep a complete line together and fit it to a given width.

```html
<dk-text single-line dir="rtl" lang="ar" style="width: 50%">
  مِنَ ٱلْجِنَّةِ وَٱلنَّاسِ ۝٦
</dk-text>
```

[Setup for Vite and plain HTML](https://github.com/DigitalKhatt/digitalkhatt-js/blob/main/packages/text-component/DEVELOPMENT.md#integration)

## Licenses

The component and engine ship with their respective MIT licenses in
`LICENSE` and `assets/LICENSE`. The Madina font includes the SIL Open Font
License 1.1 in `assets/fonts/madina/LICENSE`. See `assets/MPLib-NOTICES.txt`
and `THIRD-PARTY-NOTICES.txt` for additional notices.
