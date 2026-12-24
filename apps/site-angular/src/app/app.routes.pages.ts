import { Routes } from '@angular/router';
import { WasmMasahifComponent } from './components/wasm_masahif/quran.component';

// The static reader lives at /mushaf/ and accepts the same page and lines
// query parameters as /text/newmadina on the full website.
export const routes: Routes = [{
  path: '**',
  component: WasmMasahifComponent,
  data: { textComponent: true, standaloneReader: true },
}];
