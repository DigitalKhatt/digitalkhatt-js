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
  const minOpening = policy.rules.reduce((min, rule) => Math.min(min, rule.cost[0]), Infinity);
  const widths = new Cache(2048);
  const positioned = new Cache(2048);
  const wordChoices = new Cache(1024);
  const candidates = new Cache(512);
  const width = text => widths.get(text) ?? widths.remember(text, shaper.advance(text, []));

  // Send only consecutive cache misses. Bound the lookahead so a narrow
  // column never requires copying the whole remaining paragraph into WASM.
  function measurePrefixes(text, groups, i, capacity, batchSize) {
    const start = groups[i].start;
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
        const batch = shaper.prefixWidths(text.slice(start, start + ends.at(-1)), ends, capacity);
        // The batch stops at the first overflow, which is cached too.
        for (let k = 0; k < batch.length; ++k)
          widths.remember(text.slice(start, start + ends[k]), batch[k]);
      }
      const naturalWidth = widths.get(span);
      if (naturalWidth > capacity && j > i) break;
      spans.push({ start, end, capacity, naturalWidth, text: span });
      if (naturalWidth > capacity) break;
    }
    return spans;
  }

  // Identify the bases on the whole candidate, then measure a word with
  // its neighbours. Widths include any cross-word positioning effects.
  function inspect(text) {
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
    return words.map(({ start, end, slots }, word) => {
      const origin = words[word - 1]?.start ?? start;
      const window = text.slice(origin, words[word + 1]?.end ?? end);
      const local = slots.map(g => ({ ...g, cluster: g.cluster - origin }));
      const key = JSON.stringify([window, local]);
      const choices = wordChoices.get(key) ?? wordChoices.remember(key,
        opportunities(local, policy, sites => {
          const natural = width(window);
          return shaper.trialWidths(window, sites).map(value => value - natural);
        }));
      return choices.map(choice => ({ ...choice, word, edits: shift(choice.edits, origin) }));
    });
  }

  function positionedWidth(text, edits) {
    // Cache advance only. The same edits can fit one measure but overflow
    // another, so spacing, feasibility and costs are always reconsidered.
    const key = JSON.stringify([text, edits]);
    return positioned.get(key) ?? positioned.remember(key, shaper.advance(text, edits));
  }

  function fit(line, spacesFirst) {
    const { text, capacity, naturalWidth } = line;
    const gap = capacity - naturalWidth;
    const spaces = text.split(' ').length - 1;
    const reserve = spacesFirst ? policy.spaceAllowance * spaces : 0;
    // The no-edit state wins ties. If even opening a site costs as much
    // as all the spacing, there is no need to identify or measure sites.
    const spacingOnly = gap <= reserve || spacingCost(gap, spaces, policy) <= minOpening;
    const options = spacingOnly ? [] : candidates.get(text) ?? candidates.remember(text, inspect(text));
    let result = fitWords(options, gap, spaces, policy, spacesFirst);
    if (!result) return false;
    const edits = result.changes.flatMap(change => change.edits);
    // Recheck the combined action with full-line GPOS. Never render an
    // overflow or an edit whose shaped base no longer matches its rule.
    let actual = edits.length ? positionedWidth(text, edits) : naturalWidth;
    if (actual !== naturalWidth + result.gain) {
      if (!spaces) return false;
      if (actual <= naturalWidth || actual > capacity - reserve) {
        result = fitWords([], gap, spaces, policy, spacesFirst);
        actual = naturalWidth;
      }
      result.spaceCost = spacingCost(capacity - actual, spaces, policy);
    }
    Object.assign(line, { width: capacity, changes: result.changes,
      applied: result.changes.length, extraSpace: capacity - actual,
      glyphCost: result.glyphCost, spaceCost: result.spaceCost });
    return true;
  }

  return function plan({ text, firstWidth, lineWidth, justifyLast = false, spacesFirst = false }) {
    if (!(lineWidth > 0 && firstWidth >= 0 && firstWidth <= lineWidth)) throw new RangeError('Invalid paragraph widths');
    const groups = groupsFor(text);
    const n = groups.length;
    const startsOnNewLine = n > 0 && firstWidth < lineWidth &&
      width(text.slice(groups[0].start, groups[0].end)) > firstWidth;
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
        const justify = gap > 0 && (line.end !== groups[n - 1].end || justifyLast);
        line.stretchCost = justify ? policy.stretchWeight * (gap / policy.nuqta) ** 2 / (capacity / 1000) : 0;
        line.cost = line.stretchCost;
        line.fallback = gap < 0;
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
        if (!line.fallback) line.cost = line.stretchCost + line.glyphCost + line.spaceCost;
        if (line.fallback || line.cost > line.stretchCost) dirty = i;
      }
    }
    const lines = [];
    for (let i = 0; i < n; i = best[i].next) {
      const { needsFit, ...line } = best[i].line;
      if (!line.changes) Object.assign(line, { width: line.naturalWidth, changes: [], applied: 0,
        extraSpace: 0, glyphCost: 0, spaceCost: 0 });
      // The local renderer publishes changes to callers. Keep its objects
      // separate from the cached choices used by later layouts.
      line.changes = line.changes.map(c => ({ ...c, edits: c.edits.map(e => ({ ...e })) }));
      line.edits = line.changes.flatMap(c => c.edits);
      lines.push(line);
    }
    return { lines, startsOnNewLine, cost: best[0].cost };
  };
}
