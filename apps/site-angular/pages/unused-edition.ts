// Pages resolves its edition from the route and ships only the comparison layouts.
import type { MushafLayoutType, QuranTextService } from '../src/app/services/qurantext.service';

export function readerEdition(type: MushafLayoutType): QuranTextService {
  throw new Error('Unavailable reader edition ' + type);
}
