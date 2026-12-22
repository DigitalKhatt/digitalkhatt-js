import { test } from 'node:test';
import assert from 'node:assert/strict';
import { madina } from '../comparison/madina-policy.js';
import { opportunities, fitWords } from '../comparison/opportunities.js';
import { createPlanner } from '../comparison/glyph-paragraph.js';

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

test('adjust ordinary lam–heh conservatively and protect the dedicated ligature forms', () => {
  const ordinary = [base('lam.init', 0, 1), base('heh.fina', 3)];
  for (const shrink of [false, true]) {
    const choices = opportunities(ordinary, madina, width, shrink);
    assert.ok(choices.length > 0 && choices.every(c => c.contextCost === madina.existing.sameSubword));
    assert.deepEqual(opportunities([base('lam.medi.allah', 0), base('heh.fina.allah', 3)],
      madina, width, shrink), []);
    assert.deepEqual(opportunities([base('lam.init.lamalef', 0), base('alef.fina.lamalef', 3)],
      madina, width, shrink), []);
  }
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
  bad({ ...madina, maxExtraSpace: -1 });
  bad({ ...madina, maxShrink: Infinity });
  bad({ ...madina, maxShrink: 1.1 });
  bad({ ...madina, rules: [{ ...madina.rules[0], shrink: 'yes' }] });
  bad({ ...madina, existing: { sameSubword: -1, otherSubword: 0 } });
  for (const override of [{ cost: [1, -1, 0] }, { ratio: Infinity }, { steps: [] },
    { match: [['a'], ['b'], ['c']] }, { replace: { missing: 'other' } }])
    bad({ ...madina, rules: [{ ...madina.rules[0], ...override }] });
});

test('a narrower join keeps both forms, with positive costs based on the measured reduction', () => {
  const [small, large] = opportunities(join, madina, width, true);
  assert.equal(small.kind, 'shrink');
  assert.deepEqual(small.edits.map(e => [e.from, e.to, e.left || 0, e.right || 0]), [
    ['meem.init', 'meem.init', -0.125, 0], ['alef.fina', 'alef.fina', 0, -0.125],
  ]);
  assert.equal(small.length, -small.gain / madina.nuqta);
  assert.ok(large.gain < small.gain && small.gain < 0 && large.cost > small.cost && small.cost > 0);
  assert.equal(fitWords([[small, large]], -40, 1, madina, true).changes[0], large);
  assert.equal(fitWords([[small, large]], -40, 0, madina, false), null);
  assert.equal(fitWords([[small, large]], -75, 1, madina, false), null);
  assert.equal(fitWords([[small], [large]], -75, 1, madina, false).changes.length, 2);
});

test('consider overfull candidates only if a real contraction passes full positioning', () => {
  const text = 'a b c';
  let rejected = false;
  const shaper = fakeShaper((s, edits) => {
    if (!edits.length) return 200 * s.length;
    if (rejected && s === text) return -1;
    return 200 * s.length - 31;
  }, s => s.startsWith('a') ? [base('behshape.isol', 0)] : []);
  const layout = (policy, width) => createPlanner(shaper, policy)({ text, firstWidth: width, lineWidth: 1300 });
  const fit = layout(madina, 970);
  assert.equal(fit.lines.length, 1);
  assert.equal(fit.lines[0].naturalWidth, 1000);
  assert.equal(fit.lines[0].width, 970);
  assert.equal(fit.lines[0].extraSpace, 1);
  assert.equal(fit.lines[0].changes[0].edits[0].to, 'behshape.isol');
  assert.equal(layout({ ...madina, maxShrink: 0 }, 970).lines.length, 2);
  assert.equal(layout(madina, 950).lines.length, 2);
  rejected = true;
  assert.equal(layout(madina, 970).lines.length, 2);
  shaper.trialWidths = (_, sites) => sites.flatMap(site => site.steps.map(() => -1));
  assert.equal(layout(madina, 970).lines.length, 2);
});

test('never turn a short unfillable line into a single enormous gap', () => {
  const plan = createPlanner(fakeShaper(s => s.length * 100, () => []));
  const result = plan({ text: 'a b', firstWidth: 2500, lineWidth: 2500, justifyLast: true });
  assert.equal(result.lines.length, 1);
  assert.ok(result.lines[0].fallback);
  assert.ok(result.lines[0].extraSpace <= madina.maxExtraSpace);
  assert.ok(result.lines[0].width < result.lines[0].capacity);
});

test('preserve a supplied line and use only the residual horizontal scale', () => {
  const text = 'a b c';
  const shaper = fakeShaper((s, edits) => s.length * 200 + (edits[0]?.left ?? 0) * 100,
    s => s.startsWith('a') ? [base('a.isol', 0)] : []);
  shaper.prefixWidths = () => assert.fail('A prescribed line has no break candidates');
  const rule = { id: 'tail', match: [['a.isol']], steps: [1], cost: [0.1, 0, 0] };
  const plan = createPlanner(shaper, { ...madina, rules: [rule, { ...rule, shrink: true }] });
  for (const [width, advance, extra, gain] of [[1100, 1100, 0, 100], [950, 950, 50, -100],
    [700, 900, 0, -100], [2200, 1700, 600, 100]]) {
    const result = plan({ text, firstWidth: width, lineWidth: width, singleLine: true });
    assert.equal(result.lines.length, 1);
    const [line] = result.lines;
    assert.equal(line.text, text);
    assert.equal(line.width, advance);
    assert.equal(line.extraSpace, extra);
    assert.equal(line.changes[0].gain, gain);
    assert.equal(line.scaleX, width / advance);
    assert.equal(line.fallback, width !== advance);
  }
});

test('a fixed line handles a lone word and a rejected combined edit without adding gaps', () => {
  const shaper = fakeShaper((s, edits) => edits.length && s === 'a b c' ? -1 : s.length * 100 + edits.length * 100,
    s => s.startsWith('a') ? [base('a.isol', 0)] : []);
  const plan = createPlanner(shaper, { ...madina, rules: [
    { id: 'tail', match: [['a.isol']], steps: [1], cost: [0.1, 0, 0] },
  ] });
  const fixed = text => plan({ text, firstWidth: 600, lineWidth: 600, singleLine: true }).lines;
  assert.deepEqual(fixed(''), []);
  assert.equal(fixed('a')[0].scaleX, 3);
  assert.equal(fixed('a')[0].extraSpace, 0);
  const [line] = fixed('a b c');
  assert.equal(line.applied, 0);
  assert.equal(line.extraSpace, 100);
  assert.equal(line.scaleX, 1);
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
