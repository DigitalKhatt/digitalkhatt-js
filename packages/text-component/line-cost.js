// Relative penalties for a whole line. Changing these values can change
// line breaks, but never the font's choice of kashidas at a given width.
export const lineCosts = Object.freeze({
  stretch: 0.30,     // fraction of target width for one unit of stretch cost
  shrink: 0.06,      // fraction for one unit of shrink cost
  space: 160,        // comfortable space advance in Madina font units
  spaceExcess: 65,   // cubic penalty above the comfortable width
  scale: 0.015,      // residual horizontal distortion after fitting
});

export function costSettings(overrides = {}) {
  const costs = { ...lineCosts, ...overrides };
  for (const [key, value] of Object.entries(costs)) {
    if (!Object.hasOwn(lineCosts, key) || !Number.isFinite(value) || value <= 0)
      throw new TypeError('Invalid line cost parameter ' + key);
  }
  return costs;
}

// Before fitting, the gap can be split between adjustment and residual.
// Minimize (a/r)^2 + ((gap-a)/s)^2 over all adjustments a, ignoring
// nonnegative space costs. Adjusting opposite to the gap only costs more.
export function lowerBound(natural, target, costs) {
  const gap = (target - natural) / target;
  const rate = gap < 0 ? costs.shrink : costs.stretch;
  return gap ** 2 / (rate ** 2 + costs.scale ** 2);
}

export function scoreFit(line, costs) {
  // The policy returns the advance before any remaining horizontal scale.
  const adjustment = line.width - line.naturalWidth;
  const rate = adjustment < 0 ? costs.shrink : costs.stretch;
  line.stretchCost = (adjustment / (rate * line.capacity)) ** 2;
  const excess = Math.max(0, line.spaceWidth - costs.space);
  line.spaceCost = (excess / costs.spaceExcess) ** 3;
  const residual = line.width - line.capacity;
  line.scaleCost = (residual / (costs.scale * line.capacity)) ** 2;
  line.cost = line.stretchCost + line.spaceCost + line.scaleCost;
}
