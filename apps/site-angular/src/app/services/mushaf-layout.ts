import type { ActivatedRouteSnapshot } from '@angular/router';
import { MushafLayoutType, QuranTextService } from './qurantext.service';

export type MadinaLayout = 'optimized' | 'v4';

export function selectedLayout(route: ActivatedRouteSnapshot): MadinaLayout {
  return route.queryParamMap.get('layout') === 'v4' ? 'v4' : 'optimized';
}

// Load only the selected layout. Retain its assembled lines and outline for
// repeated comparisons without running the text preparation again.
const editions = new Map<MadinaLayout, QuranTextService>();

export async function resolveMadinaLayout(route: ActivatedRouteSnapshot) {
  const name = selectedLayout(route);
  const cached = editions.get(name);
  if (cached) return cached;
  const [corpus, layout] = await Promise.all([
    import('./madina/corpus.json'),
    name === 'v4' ? import('./madina/v4.json') : import('./madina/optimized.json')
  ]);
  const edition = new QuranTextService(MushafLayoutType.NewMadinah, corpus.default, layout.default);
  editions.set(name, edition);
  return edition;
}
