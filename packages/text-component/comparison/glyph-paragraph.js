import { madina } from './madina-policy.js';
import { validatePolicy, opportunities, fitWords, spacingCost } from './opportunities.js';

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

const shift = (edits, offset) => edits.map(e => ({ ...e, cluster: e.cluster + offset }));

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

export function createPlanner(shaper, policy = madina) {
  validatePolicy(policy);
  const minOpening = policy.rules.reduce((min, rule) => rule.shrink ? min : Math.min(min, rule.cost[0]), Infinity);
  const shrink = policy.rules.some(rule => rule.shrink) ? policy.maxShrink ?? 0 : 0;
  const limit = capacity => capacity + Math.floor(capacity * shrink);
  const widths = new Cache(2048);
  const positioned = new Cache(512);
  const wordChoices = new Cache(1024);
  const candidates = new Cache(256);
  const width = text => widths.get(text) ?? widths.remember(text, shaper.advance(text, []));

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

  // Identify the bases on the whole candidate, then measure a word with
  // its neighbours. Widths include any cross-word positioning effects.
  function inspect(text, shrinking) {
    const bases = shaper.bases(text);
    const words = [];
    let slot = 0;
    for (const { 0: word, index: start } of text.matchAll(/[^ ]+/g)) {
      const end = start + word.length;
      const slots = [];
      while (slot < bases.length && bases[slot].cluster < end) {
        const base = bases[slot++];
        if (base.cluster >= start) slots.push(base);
      }
      words.push({ start, end, slots });
    }
    const origins = [];
    const choices = words.map(({ start, end, slots }, word) => {
      const origin = words[word - 1]?.start ?? start;
      origins.push(origin);
      const window = text.slice(origin, words[word + 1]?.end ?? end);
      const local = slots.map(g => ({ ...g, cluster: g.cluster - origin }));
      const key = JSON.stringify([shrinking, window, local]);
      return wordChoices.get(key) ?? wordChoices.remember(key,
        opportunities(local, policy, sites => {
          const natural = width(window);
          // -1 is a rejected trial, never a large contraction.
          return shaper.trialWidths(window, sites).map(value => value < 0 ? null : value - natural);
        }, shrinking));
    });
    // Cache each word's alternatives once. Only the winning edits need
    // copies with clusters translated to this candidate's line origin.
    return { choices, origins };
  }

  function positionedWidth(text, edits) {
    // Cache advance only. The same edits can fit one measure but overflow
    // another, so spacing, feasibility and costs are always reconsidered.
    const key = JSON.stringify([text, edits]);
    return positioned.get(key) ?? positioned.remember(key, shaper.advance(text, edits));
  }

  function fit(line, spacesFirst, singleLine = false) {
    const { text, capacity, naturalWidth } = line;
    const gap = capacity - naturalWidth;
    const shrinking = gap < 0;
    const spaces = text.split(' ').length - 1;
    const reserve = spacesFirst && !shrinking
      ? Math.min(policy.spaceAllowance, policy.maxExtraSpace ?? Infinity) * spaces : 0;
    // The no-edit state wins ties. If even opening a site costs as much
    // as all the spacing, there is no need to identify or measure sites.
    const spacingOnly = !shrinking && (gap <= reserve || spacingCost(gap, spaces, policy) <= minOpening);
    const key = (shrinking ? '-' : '+') + text;
    const options = spacingOnly ? null : candidates.get(key) ?? candidates.remember(key, inspect(text, shrinking));
    let result = fitWords(options?.choices ?? [], gap, spaces, policy, spacesFirst, singleLine);
    if (!result) return false;
    result.changes = result.changes.map((choice, i) => {
      const word = result.indices[i];
      return { ...choice, word, edits: shift(choice.edits, options.origins[word]) };
    });
    const edits = result.changes.flatMap(change => change.edits);
    // Recheck the combined action with full-line GPOS. Never render an
    // overflow or an edit whose shaped base no longer matches its rule.
    let actual = edits.length ? positionedWidth(text, edits) : naturalWidth;
    if (singleLine) {
      if (actual < 0 || (shrinking ? actual > naturalWidth : actual < naturalWidth || actual > capacity - reserve)) {
        result = fitWords([], gap, spaces, policy, spacesFirst, true);
        actual = naturalWidth;
      }
      const extraSpace = Math.max(0, Math.min(capacity - actual,
        Math.floor(spaces * (policy.maxExtraSpace ?? Number.MAX_VALUE))));
      const width = actual + extraSpace;
      Object.assign(line, { width, extraSpace, changes: result.changes, applied: result.changes.length,
        glyphCost: result.glyphCost, spaceCost: spacingCost(extraSpace, spaces, policy),
        scaleX: width ? capacity / width : 1, fallback: width !== capacity });
      return true;
    }
    if (actual !== naturalWidth + result.gain) {
      if (shrinking && (actual < 0 || actual >= naturalWidth || actual > capacity)) return false;
      if (!shrinking && (actual <= naturalWidth || actual > capacity - reserve)) {
        result = fitWords([], gap, spaces, policy, spacesFirst);
        if (!result) return false;
        actual = naturalWidth;
      }
      result.spaceCost = spacingCost(capacity - actual, spaces, policy);
      if (!Number.isFinite(result.spaceCost)) return false;
    }
    Object.assign(line, { width: capacity, changes: result.changes,
      applied: result.changes.length, extraSpace: capacity - actual,
      glyphCost: result.glyphCost, spaceCost: result.spaceCost });
    return true;
  }

  return function plan({ text, firstWidth, lineWidth, justifyLast = false, spacesFirst = false, singleLine = false }) {
    if (!(lineWidth > 0 && firstWidth >= 0 && firstWidth <= lineWidth)) throw new RangeError('Invalid paragraph widths');
    if (singleLine && text) {
      // Bypass the paragraph search, including the lookahead cutoff for
      // overfull candidates. The source supplies both ends of this line.
      const line = { text, start: 0, end: text.length, capacity: lineWidth, naturalWidth: width(text) };
      fit(line, spacesFirst, true);
      line.edits = line.changes.flatMap(c => c.edits);
      line.stretchCost = 0;
      line.cost = line.glyphCost + line.spaceCost;
      return { startsOnNewLine: false, cost: line.cost, lines: [line] };
    }
    const groups = groupsFor(text);
    const n = groups.length;
    let startsOnNewLine = false;
    if (n && firstWidth < lineWidth) {
      const first = text.slice(groups[0].start, groups[0].end);
      const naturalWidth = width(first);
      startsOnNewLine = naturalWidth > limit(firstWidth) || (naturalWidth > firstWidth &&
        !fit({ text: first, capacity: firstWidth, naturalWidth }, spacesFirst));
    }
    // A short final line is unmodified. No other breaks can improve on
    // this zero-cost fit, however many inline elements share the row.
    const initial = startsOnNewLine ? lineWidth : firstWidth;
    if (n && !justifyLast && (n === 1 || text.length <= 128) && width(text) <= initial) {
      const naturalWidth = width(text);
      return { startsOnNewLine, cost: 0, lines: [{ text, start: 0, end: text.length, capacity: initial,
        naturalWidth, width: naturalWidth, cost: 0, fallback: false, changes: [], edits: [], applied: 0,
        extraSpace: 0, glyphCost: 0, spaceCost: 0, stretchCost: 0 }] };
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
        const justify = gap < 0 ? line.naturalWidth <= limit(capacity)
          : gap > 0 && (line.end !== groups[n - 1].end || justifyLast);
        line.stretchCost = justify ? policy.stretchWeight * (gap / policy.nuqta) ** 2 / (capacity / 1000) : 0;
        line.cost = line.stretchCost;
        line.fallback = gap < 0 && !justify;
        line.needsFit = justify;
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
        line.fallback = !fit(line, spacesFirst);
        if (!line.fallback) line.cost = line.glyphCost + line.spaceCost + line.stretchCost;
        if (line.fallback || line.cost > line.stretchCost) dirty = i;
      }
    }
    const lines = [];
    for (let i = 0; i < n; i = best[i].next) {
      const { needsFit, ...line } = best[i].line;
      if (!line.changes) Object.assign(line, { width: line.naturalWidth, changes: [], applied: 0,
        extraSpace: 0, glyphCost: 0, spaceCost: 0 });
      line.edits = line.changes.flatMap(c => c.edits);
      lines.push(line);
    }
    return { lines, startsOnNewLine, cost: best[0].cost };
  };
}
