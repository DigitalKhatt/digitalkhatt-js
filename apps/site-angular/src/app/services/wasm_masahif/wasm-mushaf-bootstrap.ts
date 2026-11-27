import { MushafLayoutType } from '../qurantext.service';
import { loadDigitalKhatt } from '../../../../../../packages/wasm/load-fonts.js';

export async function loadWasmModuleWithAllFonts(
  onStatus?: (message: string) => void,
): Promise<{ module: any; otLayouts: Record<MushafLayoutType, any> }> {
  const { module, layouts } = await loadDigitalKhatt(
    '/assets/wasm_masahif/', ['madina', 'oldmadina', 'indopak'], onStatus);
  return {
    module,
    otLayouts: {
      [MushafLayoutType.NewMadinah]: layouts.madina,
      [MushafLayoutType.OldMadinah]: layouts.oldmadina,
      [MushafLayoutType.IndoPak15Lines]: layouts.indopak,
    },
  };
}
