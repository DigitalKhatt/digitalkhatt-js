import { resolveMadinaLayout } from './services/mushaf-layout';
import { Routes } from '@angular/router';
import { WasmMasahifComponent } from './components/wasm_masahif/quran.component';

// The static reader lives at /mushaf/ and accepts the same page, layout and lines
// query parameters as /text/newmadina on the full website.
export const routes: Routes = [{
  path: '**',
  component: WasmMasahifComponent,
  runGuardsAndResolvers: 'paramsOrQueryParamsChange',
  resolve: { textLayout: resolveMadinaLayout },
  data: { textComponent: true, standaloneReader: true },
}];
