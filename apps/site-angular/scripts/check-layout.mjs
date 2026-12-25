// Verify the committed assets without requiring the optimizer or its SQLite database.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

const { values: { font }, positionals } = parseArgs({
  options: { font: { type: 'string' } }, allowPositionals: true
});
const defaults = {
  madina: ['optimized.json', 'v4.json', 'v2.json'],
  oldmadina: ['v1.json'],
  indopak: ['original.json'],
};
assert(!font || Object.hasOwn(defaults, font), 'Unknown font ' + font);
assert(positionals.length <= 1, 'Expected at most one layout filename');
const fonts = font ? [font] : positionals.length ? ['madina'] : Object.keys(defaults);
const originals = {
  madina: ['qpc_v2_layout', 30],
  oldmadina: ['qpc_v1_layout', 20],
  indopak: ['indopak_15_lines_layout', 49],
};
const profile = JSON.parse(await readFile(new URL('./original-layouts.json', import.meta.url), 'utf8'));
for (const name of fonts) {
  const directory = new URL(`../src/app/services/${name}/`, import.meta.url);
  const read = async path => JSON.parse(await readFile(new URL(path, directory), 'utf8'));
  const { id, structureFingerprint, words, titles, basmalas } = await read('corpus.json');
  assert.match(structureFingerprint, /^[0-9a-f]{64}$/);
  const digest = createHash('sha256').update(JSON.stringify([{ titles, basmalas }, words])).digest('hex');
  assert.equal(digest, id, name + ' corpus has changed');
  assert.equal(titles.length, 114);
  assert.equal(basmalas.length, 114);
  assert.equal(words.filter(word => word.includes('۝')).length, 6236);

  const runtime = name === 'madina' && positionals[0] !== 'v2.json'
    ? JSON.parse(await readFile(new URL('../../../packages/text-component/assets/runtime.json', import.meta.url), 'utf8'))
    : null;
  const paths = positionals.length ? positionals : defaults[name];
  const layouts = await Promise.all(paths.map(read));
  const reference = layouts[paths.indexOf('v4.json')];
  if (reference) assert.equal(reference.id, 'qpc_v4_layout');
  for (const [index, layout] of layouts.entries()) {
    assert.equal(layout.structureFingerprint, structureFingerprint, 'Layout uses different word identities');
    checkLayout(layout, name, id, words.length);
    if (name !== 'madina' || paths[index] === 'v2.json') {
      checkOriginal(layout, name);
    } else {
      assert.match(layout.fontFingerprint, /^[0-9a-f]{64}$/);
      assert.equal(layout.fontFingerprint, runtime.fonts.madina.fingerprint,
        'Madina sources differ between the layout and dk-text runtime. Rebuild them together.');
      if (layout !== reference) {
        assert.equal(layout.interline.enabled, layout.constraints.adaptive_interline);
        if (layout.interline.enabled) {
          assert.equal(layout.interline.exceptionalLimit, layout.constraints.interline_limit);
        }
      }
      if (!reference) continue;
      assert.deepEqual(layout.geometry, reference.geometry, 'The comparison requires matching page geometry');
      assert.equal(layout.pages.length, reference.pages.length, 'Page counts differ');
    }
  }
}

function checkLayout(layout, name, id, wordCount) {
  assert.equal(layout.corpus, id, 'Layout references another corpus');
  assert.equal(layout.pages.length, name === 'indopak' ? 610 : 604);
  const g = layout.geometry;
  const full = g.pageWidth - g.leftMargin - g.rightMargin;
  assert(full > 0 && g.lineSpacing > 0 && g.topSpace >= 0);
  const limit = layout.interline?.enabled ? layout.interline.exceptionalLimit : 0;
  assert(Number.isInteger(limit) && limit >= 0 && limit < g.lineSpacing);
  let nextWord = 1, surah = 0, lines = 0;
  let needBasmala = false;
  for (const page of layout.pages) {
    assert(page.length);
    let baseline = g.topSpace, shift = 0;
    for (const row of page) {
      assert(Array.isArray(row) && row.length >= 2 && row.length <= 5);
      const [start, end, width = 0, gap = 0, delta = 0] = row;
      lines++;
      assert(Number.isInteger(delta) && Math.abs(delta) <= limit, 'Invalid spacing at row ' + lines);
      if (row === page[0]) assert.equal(delta, 0);
      shift += delta;
      baseline += gap + delta;
      assert(Number.isInteger(width) && width >= 0 && width <= full, 'Invalid width at row ' + lines);
      assert(Number.isInteger(gap) && gap >= 0 && baseline < g.pageHeight, 'Invalid baseline at row ' + lines);
      baseline += g.lineSpacing;
      if (needBasmala) {
        assert.equal(start, 'basmallah');
        assert.equal(end, surah);
        needBasmala = false;
      } else if (start === 'surah_name') {
        assert.equal(end, ++surah);
        needBasmala = surah !== 1 && surah !== 9;
      } else {
        assert.equal(start, nextWord, 'Gap or duplicate word at row ' + lines);
        assert(Number.isInteger(end) && end >= start && end <= wordCount);
        nextWord = end + 1;
      }
    }
    assert.equal(shift, 0, 'Adaptive spacing moved the last baseline');
  }
  assert.equal(nextWord, wordCount + 1);
  assert.equal(surah, 114);
  assert(!needBasmala);
  console.log('Verified layout ' + layout.id + ' with ' + layout.pages.length + ' pages and ' + lines + ' lines.');
}

function checkOriginal(layout, name) {
  const [table, centerCount] = originals[name];
  assert.equal(layout.id, table);
  assert.deepEqual(layout.geometry, { ...profile.pageLayout, ...profile.geometryOverrides[name] });
  assert.deepEqual(layout.pages.map(page => page.length), name === 'indopak'
    ? [8, 8, ...Array(607).fill(15), 10] : [8, 8, ...Array(602).fill(15)]);
  const { pageWidth, leftMargin, rightMargin } = layout.geometry;
  const full = pageWidth - leftMargin - rightMargin;
  const centered = new Set();
  for (const [page, line] of layout.centeredAyahLines) {
    assert(Number.isInteger(layout.pages[page - 1]?.[line - 1]?.[0]), 'Expected a centered ayah');
    centered.add(page + ':' + line);
  }
  assert.equal(centered.size, centerCount);
  assert.equal(centered.size, layout.centeredAyahLines.length);
  layout.pages.forEach((page, p) => page.forEach((row, i) => {
    const slot = (p + 1) + ':' + (i + 1);
    const ratio = profile.lineRatios[name][p + 1]?.[i + 1] ?? 0;
    assert.equal(row[2] ?? 0, Math.round(full * ratio), 'Unexpected width at ' + slot);
    assert.equal(row[3] ?? 0, profile.overrides[slot]?.gapBefore ?? 0, 'Unexpected gap at ' + slot);
  }));
}
