export { configureLineCosts, type LineCosts } from './policy.js';

export interface AyahLine {
  text: string;
  start: number;
  end: number;
  /** All widths are in font units, with 1,000 units per em. */
  capacity: number;
  /** Natural advance used for line breaking. Omitted for single-line. */
  naturalWidth?: number;
  /** Actual advance returned by the font before horizontal scaling. */
  width: number;
  renderedWidth: number;
  /** Final horizontal scale, omitted on natural or underfilled lines. */
  scaleX?: number;
  /** Break cost, zero for prescribed lines. */
  cost: number;
  /** Number of adjusted bases, reported only with highlight-justification. */
  applied?: number;
  fallback: boolean;
  extraSpace: number;
  spaceWidth: number;
  spaceCost: number;
  stretchCost: number;
  scaleCost: number;
}

export interface AyahLayout {
  policy: 'standard';
  startsOnNewLine: boolean;
  cost: number;
  lines: AyahLine[];
}

export default class TextComponent extends HTMLElement {
  readonly layout?: AyahLayout | null;
  /** First rendered baseline in CSS pixels from the top of the host. */
  readonly firstBaseline: number;
  /** Extra vertical space in CSS pixels needed to clear the preceding rendered line. */
  extraLeadingAfter(previous: TextComponent): number;
  drawText(): Promise<void>;
}

declare global {
  interface HTMLElementTagNameMap {
    'dk-text': TextComponent;
    'dk-ayah': TextComponent;
  }
  interface HTMLElementEventMap {
    'dk-layout': CustomEvent<AyahLayout>;
  }
}
