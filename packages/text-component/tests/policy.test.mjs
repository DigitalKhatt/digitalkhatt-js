import { test } from 'node:test';
import assert from 'node:assert/strict';
import { madina } from '../madina-policy.js';
import { opportunities, fitWords } from '../opportunities.js';
import { createPlanner } from '../paragraph.js';

const base = (name, cluster, left = 0) => ({ name, cluster, left, right: 0 });
const join = [base('meem.init', 1), base('alef.fina', 6)];
// Model the WASM batch with an independent scalar measurement per trial.
const batch = measure => sites => sites.flatMap(({ steps, edits }) => steps.map(step =>
  measure(edits.map(e => ({ ...e, left: step * e.left, right: step * e.right })))));
const width = batch(edits => Math.round(edits.reduce((sum, g) => sum + g.left + g.right, 0) * 123.2));

function fakeShaper(advance, bases) {
  return {
    advance, bases,
    prefixWidths(text, ends, limit) {
      const widths = [];
      for (const end of ends) {
        widths.push(advance(text.slice(0, end), []));
        if (widths.at(-1) > limit) break;
      }
      return widths;
    },
    trialWidths(text, sites) { return batch(edits => advance(text, edits))(sites); },
  };
}

test('match glyph identities across marks, preserve special forms and require both endpoints', () => {
  const [short, long] = opportunities(join, madina, width);
  assert.equal(short.rule, 'final-ascender');
  assert.deepEqual(short.edits.map(e => [e.cluster, e.left, e.right]), [[1, 0.5, 0], [6, 0, 0.25]]);
  assert.ok(long.gain > short.gain && long.cost > short.cost);
  assert.deepEqual(opportunities([join[0], base('alef.fina.lamalef', 6)], madina, width), []);
  assert.deepEqual(opportunities(join, madina, batch(() => -1)), []);
  assert.deepEqual(opportunities([base('lam.init.allah', 0), base('lam.medi.allah', 1),
    base('heh.fina.allah', 2)], madina, width), []);
});

test('charge measured length, including the first substitution with no axis extension', () => {
  const [alternate] = opportunities([base('noon.fina.afterbeh', 3)], madina, batch(() => 200));
  assert.equal(alternate.step, 0);
  assert.equal(alternate.edits[0].to, 'noon.fina.expa.afterbeh');
  assert.equal(alternate.length, 200 / 123.2);
  assert.equal(alternate.cost, 0.65 + 0.65 * alternate.length + 0.2 * alternate.length ** 2);
});

test('distinguish prior subwords from existing extensions in this joining run', () => {
  const same = [base('behshape.init', 0, 1), base('meem.medi', 1), join[1]];
  const other = [base('alef.isol', 0, 1), ...join];
  const cost = g => opportunities(g, madina, width).find(c => c.rule === 'final-ascender');
  assert.equal(cost(same).contextCost, madina.existing.sameSubword);
  assert.equal(cost(other).contextCost, madina.existing.otherSubword);
  assert.ok(cost(same).cost > cost(other).cost && cost(other).cost > cost(join).cost);
  assert.equal(cost(other).subword, 1);
});

test('one choice for the whole word, including multiple subwords, with spacing as a competing option', () => {
  const a = { gain: 150, cost: 1, subword: 0 };
  const b = { gain: 150, cost: 2, subword: 1 };
  assert.equal(fitWords([[a, b]], 300, 0, madina, false), null);
  assert.deepEqual(fitWords([[a, b], [b]], 300, 0, madina, false).changes, [a, b]);
  assert.deepEqual(fitWords([[a, b]], 150, 1, madina, false).changes, [a]);
  assert.deepEqual(fitWords([[a, b]], 150, 1, madina, true).changes, []);
  assert.deepEqual(fitWords([[{ ...a, cost: 6 }]], 150, 1, madina, false).changes, []);
});

test('global breaks respond to glyph cost, preserve the first measure and keep ayah numbers attached', () => {
  // On a 500-unit line "a b c" leaves 20, but "d e" leaves 150.
  // The earlier break "a b" leaves 160 and "c d e" leaves 10.
  const widths = { a: 130, b: 160, c: 90, d: 160, e: 140, ' ': 50, '۝': 25, '٢': 25 };
  const shaper = fakeShaper(
    (text, edits) => [...text].reduce((s, c) => s + widths[c], 0) + 160 * edits.length,
    text => text.startsWith('a') ? [base('noon.isol', 0)] : []);
  const options = { text: 'a b c d e', firstWidth: 500, lineWidth: 500, justifyLast: true };
  const plan = cost => createPlanner(shaper, { ...madina, stretchWeight: 0,
    rules: [{ id: 'alternate', match: [['noon.isol']], steps: [0], cost: [cost, 0, 0] }] });
  assert.deepEqual(plan(0.1)(options).lines.map(l => l.text), ['a b', 'c d e']);
  assert.deepEqual(plan(10)(options).lines.map(l => l.text), ['a b c', 'd e']);
  const inline = plan(0.1)({ ...options, text: 'a b c d e ۝٢', firstWidth: 310 });
  assert.equal(inline.lines[0].capacity, 310);
  assert.ok(inline.lines.slice(1).every(l => l.capacity === 500));
  assert.ok(inline.lines.at(-1).text.endsWith('e ۝٢'));
  assert.equal(plan(0.1)({ ...options, firstWidth: 50 }).startsOnNewLine, true);
  assert.equal(plan(0.1)({ ...options, text: '' }).lines.length, 0);
});

test('one batch covers all sites and steps in a word, including unavailable edits', () => {
  let batches = 0;
  const choices = opportunities([...join, base('noon.isol', 9)], madina, sites => {
    ++batches;
    assert.deepEqual(sites.map(site => site.steps.length), [6, 7]);
    return [-1, 0, 104, 115, 126, 137, 80, 90, 100, 110, 120, 130, 140];
  });
  assert.equal(batches, 1);
  assert.equal(choices.length, 11);
  assert.equal(choices[0].step, 1.5);
  assert.equal(choices[0].edits[1].right, 0.75);
  assert.equal(choices[4].step, 0);
  assert.equal(choices[4].gain, 80);
  assert.equal(choices[4].subword, 1);
  assert.throws(() => opportunities(join, madina, () => []), /Incomplete/);
});

test('cache full-line advances but reconsider feasibility and spacing on resize', () => {
  let rechecks = 0;
  const shaper = fakeShaper((text, edits) => {
    let advance = text.length * 100;
    if (!edits.length) return advance;
    if (text.length === 7) {
      ++rechecks;
      if (edits.length === 2) return -1;
      advance += 5;
    }
    return advance + 100 * edits.length;
  }, text => [...text.matchAll(/a/g)].map(m => base('a.isol', m.index)));
  const planner = createPlanner(shaper, { ...madina, spaceAllowance: 50, stretchWeight: 0,
    rules: [{ id: 'tail', match: [['a.isol']], steps: [1], cost: [0.1, 0, 0] }] });
  const fit = w => planner({ text: 'a b c a', firstWidth: w, lineWidth: w, justifyLast: true }).lines[0];
  const first = fit(810);
  assert.equal(first.extraSpace, 5);
  assert.equal(first.changes[0].word, 0);
  first.changes[0].edits[0].to = 'modified-by-consumer';
  const count = rechecks;
  const next = fit(812);
  assert.equal(next.extraSpace, 7);
  assert.equal(next.changes[0].edits[0].to, 'a.isol.expa');
  assert.equal(rechecks, count);
  assert.equal(fit(800).extraSpace, 100);
  const rejected = fit(905);
  assert.equal(rejected.extraSpace, 205);
  assert.equal(rejected.applied, 0);
  assert.ok(rechecks > count);
});

test('cache batched prefixes and retain exact UTF-16 offsets and marker groups', () => {
  let calls = 0, largest = 0;
  const shaper = fakeShaper(text => text.length * 10, () => []);
  const widths = shaper.prefixWidths;
  shaper.prefixWidths = (text, ends, limit) => {
    ++calls;
    largest = Math.max(largest, ends.length);
    return widths(text, ends, limit);
  };
  const plan = createPlanner(shaper);
  const text = '۞ ا͏ٓ ب ۩ ' + Array.from({ length: 18 }, (_, i) => String.fromCharCode(97 + i)).join(' ');
  const options = { text, firstWidth: 50, lineWidth: 500 };
  const a = plan(options);
  assert.ok(largest > 1 && largest <= 16);
  const count = calls;
  assert.deepEqual(plan(options), a);
  assert.equal(calls, count);
  const b = plan({ ...options, firstWidth: 40, lineWidth: 50 });
  assert.ok(b.startsOnNewLine);
  assert.equal(b.lines[0].text, '۞ ا͏ٓ');
  assert.ok(b.lines[1].text.startsWith('ب ۩'));
  for (const l of b.lines) assert.equal(l.text, text.slice(l.start, l.end));
});

test('policy validation preserves the nonnegative DP bounds', () => {
  const bad = policy => assert.throws(() => createPlanner({}, policy), TypeError);
  bad({ ...madina, spaceAllowance: 0 });
  bad({ ...madina, existing: { sameSubword: -1, otherSubword: 0 } });
  for (const override of [{ cost: [1, -1, 0] }, { ratio: Infinity }, { steps: [] },
    { match: [['a'], ['b'], ['c']] }, { replace: { missing: 'other' } }])
    bad({ ...madina, rules: [{ ...madina.rules[0], ...override }] });
});

test('resolve only competitive lines and let spacing win before measuring expensive sites', () => {
  const inspected = [];
  const plan = createPlanner(fakeShaper(text => text.length * 100, text => {
    inspected.push(text);
    return [];
  }));
  const layout = width => plan({ text: 'a b c d e', firstWidth: width, lineWidth: width });
  const narrow = layout(320);
  assert.deepEqual(narrow.lines.map(l => l.text), ['a b', 'c d', 'e']);
  assert.ok(narrow.lines.every(l => l.fallback === false));
  assert.deepEqual(inspected, []); // 20 units of spacing cost less than any opening.
  const wider = layout(400);
  assert.deepEqual(wider.lines.map(l => l.text), ['a b', 'c d', 'e']);
  assert.deepEqual(inspected, ['a b', 'c d']);
});

test('revisit the path if an optimistic exact fit becomes a fallback', () => {
  // With zero stretch weight the first pass prefers the longest lines.
  // The remaining single word cannot absorb slack, but two pairs can.
  const shaper = fakeShaper(text => text.length * 100, () => []);
  const plan = createPlanner(shaper, { ...madina, stretchWeight: 0, rules: [] });
  const result = plan({ text: 'a b c d', firstWidth: 500, lineWidth: 500, justifyLast: true });
  assert.deepEqual(result.lines.map(l => l.text), ['a b', 'c d']);
  assert.ok(result.lines.every(l => !l.fallback && l.width === 500 && l.extraSpace === 200));
  assert.equal(result.cost, result.lines[0].cost + result.lines[1].cost);
});
