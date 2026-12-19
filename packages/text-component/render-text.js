export const unitsPerEm = 1000;

// Both the worker and the local fallback draw at the destination pixel density.
// Only the main thread needs to know where the browser places each canvas.
export function renderText({ shaper, hybrid, glyphPolicy }, options, createCanvas) {
  const { text, firstWidth, lineWidth, size, color, pad, dpr, policy } = options;
  const lines = [];
  let plan;
  // The renderer calls each factory after shaping, when positioned marks
  // (including the waqf) have their final ink bounds.
  const contextFor = (width, scale, index = 0, scaleX = 1) => (ascent, descent, measuredWidth) => {
    // Round the advance down to a CSS subpixel to avoid wrapping a full row.
    const advance = Math.floor((width || measuredWidth * scale) * 64) / 64;
    const pixels = Math.ceil(advance * dpr) + 2 * pad;
    const cssWidth = pad ? pixels / dpr : advance;
    const extraAbove = Math.max(0, Math.ceil((ascent * scale - 1.25 * size) * dpr) + 1);
    const baseline = 1.25 * size + extraAbove / dpr;
    const lineHeight = Math.ceil(1.8 * size * dpr);
    const height = Math.max(lineHeight + extraAbove, Math.ceil((baseline + descent * scale) * dpr) + 1);
    const last = !plan || index === plan.lines.length - 1;
    const extraBelow = last ? 0 : height - lineHeight - extraAbove;
    const canvas = createCanvas(pixels, height);
    const ctx = canvas.getContext('2d');
    ctx.scale(cssWidth ? pixels / cssWidth : dpr, dpr);
    ctx.translate(advance + pad / dpr, baseline);
    ctx.fillStyle = color;
    ctx.scale(scale * scaleX, scale);
    lines.push({ canvas, advance, cssWidth, baseline, extraAbove, extraBelow });
    return ctx;
  };

  if (options.singleLine && (policy === 'experimental' || options.planner === 'cpp'))
    throw new Error('single-line requires the default glyph planner');
  if (policy === 'experimental') {
    if (!shaper.previous) throw new Error('Build with DKAYAH_COMPARE to use the previous policy');
    plan = shaper.previous(text, firstWidth, lineWidth, options);
  } else if (options.planner === 'cpp') {
    if (!shaper.plan) throw new Error('Build with DKAYAH_COMPARE to use the C++ glyph planner');
    plan = shaper.plan(text, firstWidth, lineWidth, options, glyphPolicy);
  } else {
    plan = hybrid(options);
  }
  plan.policy = policy;
  plan.comparisonAvailable = typeof shaper.previous === 'function';
  const contexts = plan.lines.map((line, i) => {
    if (line.scaleX !== undefined) {
      const scale = size / unitsPerEm;
      return contextFor(line.capacity * scale, scale, i, line.scaleX);
    }
    const scale = size / unitsPerEm * Math.min(1, line.capacity / (line.width || 1));
    return contextFor(line.width * scale, scale, i);
  });
  if (contexts.length) {
    const advances = shaper.draw(plan.lines, options, contexts);
    plan.lines.forEach((line, i) => {
      delete line.features;
      delete line.sites;
      delete line.edits;
      line.renderedWidth = advances[i];
    });
  }
  return { plan, lines };
}
