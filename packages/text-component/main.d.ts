export { configureGlyphPolicy, type GlyphRule, type GlyphPolicy } from './policy.js';

export interface GlyphEdit {
  /** UTF-16 offset relative to the start of the line. */
  cluster: number;
  from: string;
  to: string;
  left: number;
  right: number;
}

export interface GlyphChange {
  kind: 'kashida' | 'alternate' | 'shrink';
  rule: string;
  word: number;
  subword: number;
  step: number;
  /** Signed change in advance. A narrower form has a negative gain. */
  gain: number;
  length: number;
  cost: number;
  contextCost: number;
  edits: GlyphEdit[];
}

export interface AyahLine {
  text: string;
  start: number;
  end: number;
  /** All widths are in font units, with 1,000 units per em. */
  capacity: number;
  naturalWidth: number;
  width: number;
  renderedWidth: number;
  /** In single-line mode, the final horizontal scale applied after shaping. */
  scaleX?: number;
  cost: number;
  applied: number;
  fallback: boolean;
  changes?: GlyphChange[];
  extraSpace?: number;
  glyphCost?: number;
  spaceCost?: number;
  stretchCost?: number;
}

export interface AyahLayout {
  policy: 'glyph' | 'experimental';
  comparisonAvailable: boolean;
  startsOnNewLine: boolean;
  cost: number;
  lines: AyahLine[];
}

export default class TextComponent extends HTMLElement {
  readonly layout?: AyahLayout | null;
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
