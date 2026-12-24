import { unitsPerEm } from './render-text.js';

export function justificationShare(parent) {
  const style = getComputedStyle(parent);
  if (style.textAlign !== 'justify') return 0;
  const value = parseFloat(style.getPropertyValue('--dk-justify-share'));
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.7;
}

let ruler;
function naturalSpace(style) {
  ruler ??= document.createElement('canvas').getContext('2d');
  ruler.font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ');
  return ruler.measureText(' ').width + (parseFloat(style.wordSpacing) || 0) +
    (parseFloat(style.letterSpacing) || 0);
}

// Transparent mark padding can cross rows. Locate the text baseline from
// the canvas margin edge and vertical-align instead of using the ink bounds.
function baseline(canvas) {
  return canvas.getBoundingClientRect().bottom + parseFloat(canvas.style.marginBottom) +
    parseFloat(canvas.style.verticalAlign);
}

// Find the words intersecting this row in logical order, including in RTL
// text. A single text node can extend several screens beyond the quotation.
function wordRect(range, node, word) {
  range.setStart(node, word.index);
  range.setEnd(node, word.index + word[0].length);
  return range.getBoundingClientRect();
}

function wordBounds(range, node, words, y) {
  function boundary(edge, lo) {
    let hi = words.length;
    while (lo < hi) {
      const i = (lo + hi) >> 1;
      if (wordRect(range, node, words[i])[edge] <= y) lo = i + 1;
      else hi = i;
    }
    return lo;
  }
  const first = boundary('bottom', 0);
  return [first, boundary('top', first)];
}

// Each entry is the last canvas of one quotation after ordinary wrapping.
// Measure only prose sharing that row, then check the same word boundaries
// after the replacements. CSS can rewrap words without adding another line.
export function expansionTargets(parent, endings) {
  const share = justificationShare(parent);
  if (!share) return;
  const rows = [];
  for (const entry of endings) {
    const { canvas, size, line } = entry;
    if (line.scaleX !== undefined || line.fallback || line.width >= line.capacity ||
        !canvas.getClientRects().length) continue;
    const base = baseline(canvas);
    let row = rows.find(r => Math.abs(r.base - base) < 1);
    if (!row) {
      row = { base, y: base - size * 0.35, entries: [], advance: 0, excess: 0, checks: [] };
      rows.push(row);
    }
    row.entries.push(entry);
    row.advance += line.width * size / unitsPerEm;
  }
  if (!rows.length) return;

  const range = document.createRange();
  const spaces = new Map();
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      const nearby = rows.filter(r => box.top <= r.y && r.y < box.bottom);
      if (!nearby.length) return;
      const words = [...node.data.matchAll(/\S+/g)];
      const owner = node.parentElement;
      if (!spaces.has(owner)) spaces.set(owner, naturalSpace(getComputedStyle(owner)));
      const natural = spaces.get(owner);
      for (const row of nearby) {
        const [first, end] = wordBounds(range, node, words, row.y);
        // Verify the words on either side of each break directly. Their
        // vertical order is the same one used by the binary searches.
        row.checks.push(y =>
          (!first || wordRect(range, node, words[first - 1]).bottom <= y) &&
          (first === words.length || wordRect(range, node, words[first]).bottom > y) &&
          (end === first || wordRect(range, node, words[end - 1]).top <= y) &&
          (end === words.length || wordRect(range, node, words[end]).top > y));
        const start = first ? words[first - 1].index + words[first - 1][0].length : 0;
        const stop = words[end]?.index ?? node.length;
        for (let i = start; i < stop; ++i) {
          if (node.data[i] !== ' ') continue;
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rect = range.getBoundingClientRect();
          // Leave room for browsers that round both ends to whole pixels.
          if (rect.width > natural + 1.5 && rect.top <= row.y && row.y < rect.bottom)
            row.excess += rect.width - natural;
        }
      }
    } else if (node.nodeType === Node.ELEMENT_NODE && !node.matches('dk-text, dk-ayah')) {
      const display = getComputedStyle(node).display;
      if (display === 'inline' || display === 'contents') node.childNodes.forEach(visit);
    }
  }
  parent.childNodes.forEach(visit);

  for (const row of rows) {
    // Leave the browser a share and at least one pixel of rounding room.
    const available = Math.min(share * row.excess, row.excess - 1);
    for (const entry of row.entries) {
      const { line, size } = entry;
      const extra = Math.floor(line.width * Math.min(0.2, available / row.advance));
      const target = Math.min(line.capacity, line.width + extra);
      if ((target - line.width) * size / unitsPerEm >= 1) entry.target = target;
    }
  }
  return () => rows.every(row => {
    const positions = row.entries.map(e => baseline(e.replacement?.canvas ?? e.canvas));
    const y = row.y + positions[0] - row.base;
    return positions.every(v => Math.abs(v - positions[0]) < 1) && row.checks.every(check => check(y));
  });
}
