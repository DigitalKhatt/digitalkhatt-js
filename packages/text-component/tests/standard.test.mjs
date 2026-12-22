import assert from 'node:assert/strict';
import { test } from 'node:test';
import { costSettings, measureCost, scoreFit } from '../line-cost.js';
import { createPlanner } from '../paragraph.js';

function mock(widths, fit) {
  const advance = text => text.split(' ').reduce((n, word) => n + widths[word] + 100, -100);
  return {
    advance,
    prefixWidths: (text, ends) => ends.map(end => advance(text.slice(0, end))),
    fit: (text, target) => ({ width: target, extraSpace: 0, spaces: text.split(' ').length - 1,
      spaceWidth: 100, ...fit?.(text, target) }),
  };
}

test('line costs respond to relative fit, final spacing and residual scale', () => {
  const costs = costSettings();
  assert.equal(measureCost(820, 1000, costs), 1);
  assert.equal(measureCost(1060, 1000, costs), 1);
  const line = { width: 1030, capacity: 1000, stretchCost: 1, spaceWidth: 225 };
  scoreFit(line, costs);
  assert.equal(line.cost, 3);
  assert.equal(line.spaceCost, 1);
  line.spaceWidth = 290;
  scoreFit(line, costs);
  assert.equal(line.spaceCost, 8);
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

test('fit metrics cache by width and text, including a prescribed single line', () => {
  let calls = 0;
  const plan = createPlanner(mock({ A: 430, B: 490 }, () => {
    ++calls;
    return { width: 1010 };
  }));
  const options = { text: 'A B', firstWidth: 10, lineWidth: 1000, singleLine: true };
  const [line] = plan(options).lines;
  assert.equal(line.scaleX, 1000 / 1010);
  assert.deepEqual(plan(options).lines[0], line);
  assert.equal(calls, 1);
  plan({ ...options, lineWidth: 980 });
  assert.equal(calls, 2);
});

test('use the available first measure, preserve CGJs and keep the verse number attached', () => {
  const text = 'ا͏ٔ ب ۝٢ ج';
  const plan = createPlanner(mock({ 'ا͏ٔ': 300, ب: 340, '۝٢': 320, ج: 400 }));
  const result = plan({ text, firstWidth: 300, lineWidth: 800 });
  assert.deepEqual(result.lines.map(l => l.text), ['ا͏ٔ', 'ب ۝٢', 'ج']);
  for (const line of result.lines) assert.equal(text.slice(line.start, line.end), line.text);
  assert.equal(plan({ text, firstWidth: 0, lineWidth: 800 }).startsOnNewLine, true);
});
