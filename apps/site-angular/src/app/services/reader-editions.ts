import { MushafLayoutType, QuranTextService } from './qurantext.service';
import madina from './madina/corpus.json';
import v2 from './madina/v2.json';
import oldMadina from './oldmadina/corpus.json';
import v1 from './oldmadina/v1.json';
import indoPak from './indopak/corpus.json';
import original from './indopak/original.json';

const sources = {
  [MushafLayoutType.NewMadinah]: [madina, v2],
  [MushafLayoutType.OldMadinah]: [oldMadina, v1],
  [MushafLayoutType.IndoPak15Lines]: [indoPak, original],
} as const;

const editions = new Map<MushafLayoutType, QuranTextService>();

// Assemble only the editions actually opened in the full site.
export function readerEdition(type: MushafLayoutType): QuranTextService {
  const existing = editions.get(type);
  if (existing) return existing;
  const [corpus, layout] = sources[type];
  const edition = new QuranTextService(type, corpus, layout);
  editions.set(type, edition);
  return edition;
}
