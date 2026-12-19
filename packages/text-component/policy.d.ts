export interface GlyphRule {
  id: string;
  match: readonly (readonly string[])[];
  steps: readonly number[];
  /** Use the steps as contraction magnitudes, retaining the current glyph. */
  shrink?: boolean;
  ratio?: number;
  replace?: Readonly<Record<string, string>>;
  /** Opening, linear and quadratic coefficients in measured nuqtas. */
  cost: readonly [number, number, number];
}

export interface GlyphPolicy {
  nuqta: number;
  spaceAllowance: number;
  /** Maximum added advance per word space, in font units. */
  maxExtraSpace?: number;
  /** Search beyond the measure by this fraction. Defaults to zero. */
  maxShrink?: number;
  spaceWeight: number;
  stretchWeight: number;
  existing: { sameSubword: number; otherSubword: number };
  rules: readonly GlyphRule[];
}

export const madina: GlyphPolicy;
/** Call before connecting the first dk-text element. */
export function configureGlyphPolicy(policy: GlyphPolicy): void;
