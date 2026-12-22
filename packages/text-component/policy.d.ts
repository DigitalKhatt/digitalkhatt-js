export interface LineCosts {
  stretch: number;
  shrink: number;
  space: number;
  spaceExcess: number;
  scale: number;
}
export const lineCosts: Readonly<LineCosts>;
/** Supply positive overrides before the first component connects. */
export function configureLineCosts(costs: Partial<LineCosts>): void;
