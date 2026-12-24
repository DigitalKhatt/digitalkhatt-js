import assert from 'node:assert/strict';
import { test } from 'node:test';
import { costSettings, lowerBound, scoreFit } from '../core/line-cost.js';
import { createPlanner } from '../core/paragraph.js';

function mock(widths, fit) {
  const advance = text => text.split(' ').reduce((n, word) => n + widths[word] + 100, -100);
  return {
    advance,
    prefixWidths: (text, ends) => ends.map(end => advance(text.slice(0, end))),
    fit: (text, target) => ({ width: Math.min(target, advance(text) + 500), extraSpace: 0, spaces: text.split(' ').length - 1,
      spaceWidth: 100, ...fit?.(text, target) }),
  };
}

test('line costs respond to relative fit, final spacing and residual scale', () => {
  const costs = costSettings({ scale: 0.03 });
  const line = { width: 1030, capacity: 1000, naturalWidth: 730, spaceWidth: 225 };
  scoreFit(line, costs);
  assert.equal(line.stretchCost, 1);
  assert.equal(line.scaleCost, 1);
  assert.equal(line.spaceCost, 1);
  assert.equal(line.cost, 3);
  line.naturalWidth = 1090;
  line.spaceWidth = 290;
  scoreFit(line, costs);
  assert.equal(line.stretchCost, 1);
  assert.equal(line.spaceCost, 8);
  line.width = line.naturalWidth;
  scoreFit(line, costs);
  assert.equal(line.stretchCost, 0);
  assert.equal(line.scaleCost, 9);
  assert.throws(() => costSettings({ scale: 0 }), TypeError);
  assert.throws(() => costSettings({ space: NaN }), TypeError);
  assert.throws(() => costSettings({ glyphCost: 5 }), TypeError);
});

test('a measured spacing penalty can change the winning break without glyph costs', () => {
  const text = 'A B C D';
  const options = { text, firstWidth: 1000, lineWidth: 1000 };
  const widths = { A: 300, B: 300, C: 180, D: 420 };
  const plain = createPlanner(mock(widths))(options);
  assert.equal(plain.lines[0].text, 'A B C');
  const plan = createPlanner(mock(widths, text => text === 'A B C' ? {spaceWidth: 300} : {}));
  const result = plan(options);
  assert.deepEqual(result.lines.map(l => l.text), ['A B', 'C D']);
  assert.equal(result.lines[1].cost, 0);
  assert.equal(result.cost, result.lines[0].cost);
  assert.ok(result.lines.every(l => !('glyphCost' in l)));
});

test('fixed rows only fit the requested width and reuse the cached result', () => {
  const targets = [];
  // A fixed line needs no advance or prefix measurements.
  const plan = createPlanner({
    fit(_, target) {
      targets.push(target);
      return { width: 1010, spaceWidth: 290, extraSpace: 190 };
    },
  });
  for (const lineWidth of [1000, 1000, 1300, 800]) {
    const result = plan({ text: 'A B', firstWidth: 10, lineWidth, singleLine: true });
    const [line] = result.lines;
    assert.equal(result.lines.length, 1);
    assert.equal(result.cost, 0);
    assert.ok(!('naturalWidth' in line));
    assert.equal(line.scaleX, lineWidth / 1010);
    assert.equal(line.fallback, false);
    assert.equal(line.spaceWidth, 290);
    assert.ok(!('adjustmentCapacity' in line));
    for (const key of ['stretchCost', 'spaceCost', 'scaleCost', 'cost'])
      assert.equal(line[key], 0);
  }
  assert.deepEqual(targets, [1000, 1300, 800]);
});

test('reflow fits only requested widths and caches each result', () => {
  const targets = [];
  const plan = createPlanner(mock({ A: 1020 }, (_, target) => {
    targets.push(target);
    return { width: target + 10 };
  }));
  const options = { text: 'A', firstWidth: 1000, lineWidth: 1000, justifyLast: true };
  const [line] = plan(options).lines;
  assert.equal(line.scaleX, 1000 / 1010);
  assert.equal(line.stretchCost, (10 / 60) ** 2);
  assert.deepEqual(plan(options).lines[0], line);
  assert.ok(!('adjustmentCapacity' in line));
  plan({ ...options, firstWidth: 980 });
  plan({ ...options, firstWidth: 1050, lineWidth: 1050 });
  assert.deepEqual(targets, [1000, 980, 1050]);
});

test('the bound covers partial fits, overshoots and opposite-direction adjustments', () => {
  for (const costs of [costSettings(), costSettings({ stretch: .05, shrink: .15, scale: .08 })]) {
    for (let naturalWidth = 600; naturalWidth <= 1200; naturalWidth += 20) {
      const estimate = lowerBound(naturalWidth, 1000, costs);
      for (let width = 580; width <= 1250; width += 5) {
        const line = { naturalWidth, capacity: 1000, width, spaceWidth: 100 };
        scoreFit(line, costs);
        assert.ok(estimate <= line.cost + 1e-12);
      }
    }
  }
});

test('use the available first measure, preserve CGJs and keep the verse number attached', () => {
  const text = 'ا͏ٔ ب ۝٢ ج';
  const plan = createPlanner(mock({ 'ا͏ٔ': 300, ب: 340, '۝٢': 320, ج: 400 }));
  const result = plan({ text, firstWidth: 300, lineWidth: 800 });
  assert.deepEqual(result.lines.map(l => l.text), ['ا͏ٔ', 'ب ۝٢', 'ج']);
  for (const line of result.lines) assert.equal(text.slice(line.start, line.end), line.text);
  assert.equal(plan({ text, firstWidth: 0, lineWidth: 800 }).startsOnNewLine, true);
});

test('a residual can change the winning break at the same target width', () => {
  const options = { text: 'A B C D', firstWidth: 1000, lineWidth: 1000 };
  const widths = { A: 300, B: 300, C: 120, D: 420 };
  assert.equal(createPlanner(mock(widths))(options).lines[0].text, 'A B C');
  const limited = mock(widths, (text, target) => {
    assert.equal(target, 1000);
    return text === 'A B C' ? { width: 972 } : {};
  });
  const result = createPlanner(limited, { scale: .02 })(options);
  assert.deepEqual(result.lines.map(l => l.text), ['A B', 'C D']);
  assert.equal(result.cost, result.lines[0].cost);
  assert.ok(result.lines.every(l => !('glyphCost' in l)));
});

test('an expensive fit invalidates a path before its other lines are measured', () => {
  const calls = new Set();
  const widths = { A: 400, B: 150, C: 150, D: 450, E: 150, F: 100, G: 350 };
  const shaper = mock(widths, text => {
    calls.add(text);
    return text === 'A B' ? { width: 650 } : {};
  });
  const plan = createPlanner(shaper);
  const result = plan({ text: 'A B C D E F G', firstWidth: 1000, lineWidth: 1000, justifyLast: true });
  assert.deepEqual(result.lines.map(l => l.text), ['A B C', 'D E', 'F G']);
  assert.ok(calls.has('A B'));
  assert.ok(!calls.has('C D') && !calls.has('E F G'));
  assert.equal(result.cost, result.lines.reduceRight((sum, line) => sum + line.cost, 0));
});

test('reuse safe boundaries and isolate contextual tails and starts on a cold paragraph', () => {
  const opts = { text: 'A B C D E', firstWidth: 850, lineWidth: 1000, justifyLast: true };
  const widths = { A: 300, B: 220, C: 310, D: 280, E: 230 };
  const shaper = mock(widths);
  const reference = createPlanner(shaper)(opts);
  let scans = 0;
  shaper.boundaryWidths = (text, offsets) => {
    ++scans;
    assert.deepEqual(offsets, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    return [0, 300, 400, -1, -1, 1030, 1130, 1410, 1510, 1740];
  };
  const plan = createPlanner(shaper);
  assert.deepEqual(plan(opts), reference);
  assert.deepEqual(plan(opts), reference);
  assert.equal(scans, 1);
});

test('lazy reflow finds the same cost as fitting every legal partition', () => {
  const words = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
  const shaper = mock({ A: 221, B: 280, C: 410, D: 163, E: 380, F: 238, G: 360 },
    (text, target) => ({
      width: target + (text.includes('D') ? 14 : 0),
      spaceWidth: text.includes('B C') ? 225 : 100,
    }));
  const costs = costSettings();
  const plan = createPlanner(shaper);
  for (let firstWidth = 600; firstWidth <= 1000; firstWidth += 25) {
    // All fits in this fixture are within the permitted scale range.
    function exhaustive(i) {
      if (i === words.length) return 0;
      const capacity = i ? 1000 : firstWidth;
      let best = Infinity;
      for (let j = i + 1; j <= words.length; ++j) {
        const text = words.slice(i, j).join(' ');
        const naturalWidth = shaper.advance(text);
        if (naturalWidth > Math.floor(1.12 * capacity)) break;
        const line = { naturalWidth, capacity, cost: 0 };
        if (naturalWidth !== capacity) {
          Object.assign(line, shaper.fit(text, capacity));
          scoreFit(line, costs);
        }
        best = Math.min(best, line.cost + exhaustive(j));
      }
      return best;
    }
    const result = plan({ text: words.join(' '), firstWidth, lineWidth: 1000, justifyLast: true });
    assert.equal(result.cost, exhaustive(0));
  }
});
