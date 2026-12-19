export interface GlyphRule {
  id: string;
  match: readonly (readonly string[])[];
  steps: readonly number[];
  ratio?: number;
  replace?: Readonly<Record<string, string>>;
  /** Opening, linear and quadratic coefficients in measured nuqtas. */
  cost: readonly [number, number, number];
}

export interface GlyphPolicy {
  nuqta: number;
  spaceAllowance: number;
  spaceWeight: number;
  stretchWeight: number;
  existing: { sameSubword: number; otherSubword: number };
  rules: readonly GlyphRule[];
}

export const madina: GlyphPolicy;
/** Call before connecting the first dk-ayah element. */
export function configureGlyphPolicy(policy: GlyphPolicy): void;
