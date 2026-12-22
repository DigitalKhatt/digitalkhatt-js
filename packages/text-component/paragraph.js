import { costSettings, measureCost, scoreFit } from './line-cost.js';

// U+0020 is the only breakable separator. Keep an ayah marker or sajda
// with the preceding word, and a rub el hizb with the following word.
function groupsFor(text) {
  const groups = [];
  for (const { 0: word, index: start } of text.matchAll(/[^ ]+/g)) {
    const end = start + word.length;
    const last = groups.at(-1);
    if (last && ('۝۩'.includes(word[0]) || '۞۝'.includes(text[last.end - 1]))) last.end = end;
    else groups.push({ start, end });
  }
  return groups;
}

// All measurements are independent of CSS size. Share them across drags
// and discard the oldest entries when the document cycles through passages.
class Cache extends Map {
  constructor(limit) {
    super();
    this.limit = limit;
  }
  remember(key, value) {
    if (this.size >= this.limit) this.delete(this.keys().next().value);
    this.set(key, value);
    return value;
  }
}

export function createPlanner(shaper, overrides) {
  const costs = costSettings(overrides);
  // Bound search, including candidates that can shrink with standard.
  const limit = capacity => Math.floor(capacity * 1.12);
  const widths = new Cache(2048);
  const fittedLines = new Cache(512);
  const width = text => widths.get(text) ?? widths.remember(text, shaper.advance(text));

  // Send only consecutive cache misses. Bound the lookahead so a narrow
  // column never requires copying the whole remaining paragraph into WASM.
  function measurePrefixes(text, groups, i, capacity, batchSize) {
    const start = groups[i].start;
    const maximum = limit(capacity);
    const spans = [];
    for (let j = i; j < groups.length; ++j) {
      const end = groups[j].end;
      const span = text.slice(start, end);
      if (!widths.has(span)) {
        const ends = [end - start];
        for (let k = j + 1; k < groups.length && ends.length < batchSize; ++k) {
          if (widths.has(text.slice(start, groups[k].end))) break;
          ends.push(groups[k].end - start);
        }
        const batch = shaper.prefixWidths(text.slice(start, start + ends.at(-1)), ends, maximum);
        // The batch stops at the first overflow, which is cached too.
        for (let k = 0; k < batch.length; ++k)
          widths.remember(text.slice(start, start + ends[k]), batch[k]);
      }
      const naturalWidth = widths.get(span);
      if (naturalWidth > maximum && j > i) break;
      spans.push({ start, end, capacity, naturalWidth, text: span });
      if (naturalWidth > maximum) break;
    }
    return spans;
  }

  function fit(line, prescribed = false) {
    const { text, capacity } = line;
    const key = capacity + ':' + text;
    const metrics = fittedLines.get(key) ?? fittedLines.remember(key, shaper.fit(text, capacity));
    Object.assign(line, metrics, { target: capacity });
    // Fixed rows fill the measure. For reflow, allow modest compression
    // after standard shrinking. Do not inflate a lone word to fill a row.
    const ratio = capacity / (metrics.width || capacity);
    const fits = ratio <= 1 || (metrics.spaces > 0 && ratio <= 1.03);
    if (prescribed || fits) line.scaleX = ratio;
    line.fallback = !prescribed && (ratio < 0.94 || !fits);
    scoreFit(line, costs);
    return line;
  }

  function natural(line) {
    return Object.assign(line, { width: line.naturalWidth, target: 0, extraSpace: 0,
      spaceWidth: 0, stretchCost: 0, spaceCost: 0, scaleCost: 0, cost: 0, fallback: false });
  }

  return function plan({ text, firstWidth, lineWidth, justifyLast = false, singleLine = false }) {
    if (!(lineWidth > 0 && firstWidth >= 0 && firstWidth <= lineWidth)) throw new RangeError('Invalid paragraph widths');
    if (singleLine && text) {
      const naturalWidth = width(text);
      const line = fit({ text, start: 0, end: text.length, capacity: lineWidth, naturalWidth,
        stretchCost: measureCost(naturalWidth, lineWidth, costs) }, true);
      return { startsOnNewLine: false, cost: line.cost, lines: [line] };
    }
    const groups = groupsFor(text);
    const n = groups.length;
    let startsOnNewLine = false;
    if (n && firstWidth < lineWidth) {
      const first = text.slice(groups[0].start, groups[0].end);
      const naturalWidth = width(first);
      startsOnNewLine = !firstWidth || naturalWidth > limit(firstWidth) || (naturalWidth > firstWidth &&
        fit({ text: first, capacity: firstWidth, naturalWidth, stretchCost: 0 }).fallback);
    }
    const initial = startsOnNewLine ? lineWidth : firstWidth;
    if (n && !justifyLast && (n === 1 || text.length <= 128) && width(text) <= initial) {
      return { startsOnNewLine, cost: 0, lines: [natural({ text, start: 0, end: text.length,
        capacity: initial, naturalWidth: width(text) })] };
    }
    // Use stretch alone as the initial lower bound on each legal line.
    // A line needing justification has an unknown fit until it is selected.
    const rows = new Array(n);
    for (let i = n - 1; i >= 0; --i) {
      const capacity = i === 0 && !startsOnNewLine ? firstWidth : lineWidth;
      // The adjacent start predicts a useful batch length on narrow rows.
      // This is a batching hint only. Keep measuring until actual overflow.
      const batchSize = Math.min(16, (rows[i + 1]?.length ?? 0) + 2);
      rows[i] = measurePrefixes(text, groups, i, capacity, batchSize);
      for (const line of rows[i]) {
        const gap = capacity - line.naturalWidth;
        const justify = gap < 0 || (gap > 0 && (line.end !== groups[n - 1].end || justifyLast));
        if (!justify) natural(line);
        else {
          line.cost = line.stretchCost = measureCost(line.naturalWidth, capacity, costs);
          line.fallback = line.naturalWidth > limit(capacity);
          line.needsFit = true;
        }
      }
    }

    // Lazy Knuth–Plass. Fit only the lines on the cheapest prospective
    // path. A measured cost can only increase, so once that path is exact
    // no unmeasured path can beat it. Revisit only the affected prefixes.
    const best = new Array(n + 1);
    best[n] = { cost: 0, fallbacks: 0 };
    let dirty = n - 1;
    while (dirty >= 0) {
      for (let i = dirty; i >= 0; --i) {
        let current;
        for (let k = rows[i].length - 1; k >= 0; --k) {
          const next = i + k + 1, tail = best[next], line = rows[i][k];
          if (k && line.fallback && line.naturalWidth > line.capacity) continue;
          const fallbacks = tail.fallbacks + Number(line.fallback);
          const cost = line.cost + tail.cost;
          // Fullest first, just as in the exhaustive search.
          if (!current || fallbacks < current.fallbacks ||
              (fallbacks === current.fallbacks && cost < current.cost)) {
            current = { next, line, cost, fallbacks };
            if (!fallbacks && !cost) break;
          }
        }
        best[i] = current;
      }
      dirty = -1;
      for (let i = 0; i < n; i = best[i].next) {
        const { line } = best[i];
        if (!line.needsFit) continue;
        line.needsFit = false;
        fit(line);
        if (line.fallback || line.cost > line.stretchCost) dirty = i;
      }
    }
    const lines = [];
    for (let i = 0; i < n; i = best[i].next) {
      const { needsFit, ...line } = best[i].line;
      lines.push(line);
    }
    return { lines, startsOnNewLine, cost: best[0].cost };
  };
}
