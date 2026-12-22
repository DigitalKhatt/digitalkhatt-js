// Relative penalties for a whole line. Changing these values can change
// line breaks, but never the font's choice of kashidas at a given width.
export const lineCosts = Object.freeze({
  stretch: 0.18,     // fraction of the measure for one unit of cost
  shrink: 0.06,
  space: 160,        // comfortable space advance in Madina font units
  spaceExcess: 65,   // cubic penalty above the comfortable width
  scale: 0.03,       // residual horizontal distortion after fitting
});

export function costSettings(overrides = {}) {
  const costs = { ...lineCosts, ...overrides };
  for (const [key, value] of Object.entries(costs)) {
    if (!Object.hasOwn(lineCosts, key) || !Number.isFinite(value) || value <= 0)
      throw new TypeError('Invalid line cost parameter ' + key);
  }
  return costs;
}

// A lower bound before the engine tries the font's substitutions. A fixed
// percentage change has the same cost on a short inline row and a full row.
export function measureCost(natural, capacity, costs) {
  const ratio = (capacity - natural) / capacity;
  return (ratio / (ratio < 0 ? costs.shrink : costs.stretch)) ** 2;
}

export function scoreFit(line, costs) {
  const excess = Math.max(0, line.spaceWidth - costs.space);
  line.spaceCost = (excess / costs.spaceExcess) ** 3;
  // The amount left after the font has spent its real stretch/shrink
  // capacity. This also charges a short unfillable row for its blank end.
  const residual = (line.width - line.capacity) / line.capacity;
  line.scaleCost = (residual / costs.scale) ** 2;
  line.cost = line.stretchCost + line.spaceCost + line.scaleCost;
}
