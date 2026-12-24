export const unitsPerEm = 1000;

// Both the worker and the local fallback draw at the destination pixel density.
// Only the main thread needs to know where the browser places each canvas.
export function renderText({ shaper, plan: breakLines }, options, createCanvas) {
  const { size, color, pad, dpr } = options;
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
    // Round the shaped glyph bounds outwards in bitmap pixels.
    const clearTop = Math.floor((baseline - ascent * scale) * dpr);
    const clearBottom = height - Math.ceil((baseline + descent * scale) * dpr);
    lines.push({ canvas, advance, cssWidth, baseline, extraAbove, extraBelow, clearTop, clearBottom });
    return ctx;
  };

  plan = breakLines(options);
  // Tajweed may depend on words across a line break. Supply the same
  // context when drawing a replacement ending, without replanning it.
  if (options.preceding) {
    plan.lines.unshift(...options.preceding.map(line => ({ ...line, target: line.capacity })));
  }
  plan.policy = 'standard';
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
      delete line.target;
      line.renderedWidth = advances[i];
    });
  }
  return { plan, lines };
}
