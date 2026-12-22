export interface LineCosts {
  /** Fraction of the target width that costs one unit of stretch. */
  stretch: number;
  /** Fraction of the target width that costs one unit of shrink. */
  shrink: number;
  space: number;
  spaceExcess: number;
  scale: number;
}
export const lineCosts: Readonly<LineCosts>;
/** Supply positive overrides before the first component connects. */
export function configureLineCosts(costs: Partial<LineCosts>): void;
