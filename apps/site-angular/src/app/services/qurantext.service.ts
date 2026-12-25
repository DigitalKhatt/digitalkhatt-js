import { InjectionToken } from '@angular/core';

export enum LineType {
  Content = 0,
  Sura,
  Basmala,
}

export enum MushafLayoutType {
  NewMadinah = 1,
  OldMadinah,
  IndoPak15Lines,
}

export const MUSHAFLAYOUTTYPE = new InjectionToken<MushafLayoutType>('MushafLayoutType used');

// Matches the ':type' route segments used by the wasm/hb/ot route configs
// (see app.routes.ts) -- e.g. WasmMasahifComponent reads/builds these to
// switch masahif via router.navigate() instead of a per-route DI provider,
// so that navigating between them reuses the same route config (and thus
// the same component instance -- see CacheRouteReuseStrategy/Angular's
// default shouldReuseRoute) rather than destroying and recreating it.
export function mushafTypeToRouteSegment(mushafType: MushafLayoutType): string {
  switch (mushafType) {
    case MushafLayoutType.OldMadinah:
      return 'oldmedina';
    case MushafLayoutType.IndoPak15Lines:
      return 'indopak15';
    default:
      return 'newmedina';
  }
}

export function mushafTypeFromRouteSegment(segment: string | null): MushafLayoutType {
  switch (segment) {
    case 'oldmedina':
      return MushafLayoutType.OldMadinah;
    case 'indopak15':
      return MushafLayoutType.IndoPak15Lines;
    default:
      return MushafLayoutType.NewMadinah;
  }
}

export interface PageGeometry {
  paperWidthMM?: number;
  pageWidth: number;
  pageHeight: number;
  leftMargin: number;
  rightMargin: number;
  topSpace: number;
  lineSpacing: number;
}

// One-based inclusive word ranges or structural references. Only exceptional
// lines need a target width or extra space. The last field is a signed adjustment to the preceding interval (FU).
type Row = [number | 'surah_name' | 'basmallah', number, number?, number?, number?];
interface Layout {
  structureFingerprint: string;
  corpus: string;
  geometry: PageGeometry;
  interline?: { enabled: boolean };
  pages: (string | number)[][][];
}

interface Corpus {
  structureFingerprint: string;
  id: string;
  words: string[];
  titles: string[];
  basmalas: string[];
}

interface LineInfo {
  lineType: LineType;
  lineWidthRatio: number;
  gapBefore: number;
  spacingChange: number;
  sajda?: { startWordIndex: number; endWordIndex: number; text: string };
}

export class QuranTextService {
  readonly geometry: PageGeometry;
  readonly textWidth: number;
  readonly adaptiveInterline: boolean;
  readonly quranText: string[][];
  readonly outline: { name: string; pageIndex: number; lineIndex: number }[] = [];
  readonly sajdas: { pageIndex: number; lineIndex: number; startWordIndex: number; endWordIndex: number }[] = [];
  private readonly quranInfo: LineInfo[][] = [];

  constructor(readonly mushafType: MushafLayoutType, corpus: Corpus, layout: Layout) {
    if (layout.corpus !== corpus.id || layout.structureFingerprint !== corpus.structureFingerprint) {
      throw new Error('Mismatched Mushaf layout and text');
    }
    this.geometry = layout.geometry;
    this.adaptiveInterline = layout.interline?.enabled ?? false;
    const { pageWidth, leftMargin, rightMargin } = this.geometry;
    this.textWidth = pageWidth - leftMargin - rightMargin;

    const sajdapatterns = "(وَٱسْجُدْ) وَٱقْتَرِب|(خَرُّوا۟ سُجَّدࣰا)|(وَلِلَّهِ يَسْجُدُ)|(يَسْجُدُونَ)۩|(فَٱسْجُدُوا۟ لِلَّهِ)|(وَٱسْجُدُوا۟ لِلَّهِ)|(ا͏ٔ͏َلَّا يَسْجُدُوا۟ لِلَّهِ)|(وَخَرَّ رَاكِعࣰا)|(يَسْجُدُ لَهُ)|(يَخِرُّونَ لِلْا͏ٔ͏َذْقَانِ سُجَّدࣰا)|(ٱسْجُدُوا۟) لِلرَّحْمَٰنِ|ٱرْكَعُوا۟ (وَٱسْجُدُوا۟)";
    const sajdaRegExpr = new RegExp(sajdapatterns, 'du');

    this.quranText = layout.pages.map((page, pageIndex) => {
      const pageInfo: LineInfo[] = [];
      this.quranInfo.push(pageInfo);
      return page.map((row, lineIndex) => {
        if (row.length < 2 || row.length > 5 || !row.slice(1).every(Number.isInteger) ||
            !(Number.isInteger(row[0]) || row[0] === 'surah_name' || row[0] === 'basmallah')) {
          throw new Error('Invalid Mushaf layout row');
        }
        const [start, end, width, gapBefore = 0, spacingChange = 0] = row as Row;
        // Native export already applied the font's text transformations.
        const line = typeof start === 'number'
          ? corpus.words.slice(start - 1, end).join(' ')
          : (start === 'surah_name' ? corpus.titles : corpus.basmalas)[end - 1];
        const lineInfo: LineInfo = {
          lineWidthRatio: width ? width / this.textWidth : 1,
          lineType: start === 'surah_name' ? LineType.Sura :
            start === 'basmallah' ? LineType.Basmala : LineType.Content,
          gapBefore, spacingChange,
        };
        pageInfo.push(lineInfo);
        if (lineInfo.lineType === LineType.Sura) {
          this.outline.push({ name: line, pageIndex, lineIndex });
        }

        const match = line.match(sajdaRegExpr);
        if (match) {
          // The renderers index space-delimited words in the displayed line.
          // A database token may itself contain a space, e.g. after ۞.
          const group = match.findIndex((text, i) => i > 0 && !!text);
          const [start, end] = match.indices[group];
          const startWordIndex = line.slice(0, start).split(' ').length - 1;
          const endWordIndex = line.slice(0, end).split(' ').length - 1;
          lineInfo.sajda = { startWordIndex, endWordIndex, text: match[group] };
          this.sajdas.push({ pageIndex, lineIndex, startWordIndex, endWordIndex });
        }
        return line;
      });
    });
  }

  getLineInfo(pageIndex: number, lineIndex: number): LineInfo {
    return this.quranInfo[pageIndex][lineIndex];
  }

  get nbPages(): number {
    return this.quranText.length;
  }
}
