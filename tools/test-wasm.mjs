// Run the production loaders against the local release assets without an HTTP server.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { load } from '../packages/text-component/core/load.js';
import { loadDigitalKhatt } from '../packages/wasm/load-fonts.js';

globalThis.window = globalThis;
globalThis.location = new URL('../packages/', import.meta.url);
globalThis.fetch = async url => {
  const file = new URL(url);
  assert.equal(file.protocol, 'file:');
  const type = file.pathname.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
  return new Response(await readFile(file), { headers: { 'Content-Type': type } });
};

const text = 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ';

test('dk-text loads Madina and measures text', async t => {
  const { shaper } = await load();
  t.after(() => shaper.delete());
  assert(shaper.advance(text) > 0);
});

function outline(layout, glyph) {
  const curves = [];
  layout.displayGlyph(glyph.codepoint, glyph.lefttatweel, glyph.righttatweel, {
    beginPath() {},
    moveTo(x, y) { curves.push([x, y]); },
    bezierCurveTo(...points) { curves.push(points); },
    closePath() {},
    fill() {},
  });
  assert(curves.some(points => points.length === 6));
  assert(curves.every(points => points.every(Number.isFinite)));
  return curves;
}

test('each Angular font regenerates the same stretched outlines after clearing alternates', async t => {
  const names = ['madina', 'oldmadina', 'indopak'];
  const { module, layouts } = await loadDigitalKhatt('./wasm/assets/', names);
  t.after(() => Object.values(layouts).forEach(layout => layout.delete()));
  const lines = new module.VectorString();
  const widths = new module.VectorDouble();
  const types = new module.VectorInt();
  t.after(() => [lines, widths, types].forEach(vector => vector.delete()));
  lines.push_back(text);
  widths.push_back(1);
  types.push_back(0);
  for (const name of names) {
    const result = layouts[name].shapeMushafPage(0, 1, true, false, lines, widths, types);
    const page = result.page;
    t.after(() => {
      page.delete();
      result.originalPage.delete();
      result.delete();
    });
    assert.equal(page.size(), 1, name);
    const glyphs = page.get(0).glyphs;
    t.after(() => glyphs.delete());
    const variants = Array.from({ length: glyphs.size() }, (_, i) => glyphs.get(i))
      .filter(glyph => glyph.lefttatweel || glyph.righttatweel);
    assert(variants.length > 0, name);
    const expected = variants.map(glyph => outline(layouts[name], glyph));
    layouts[name].trimAlternates();
    assert.deepEqual(variants.map(glyph => outline(layouts[name], glyph)), expected, name);
    layouts[name].clearAlternates();
    assert.deepEqual(variants.map(glyph => outline(layouts[name], glyph)), expected, name);
  }
});
