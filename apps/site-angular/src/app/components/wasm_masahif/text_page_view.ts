import type TextComponent from '../../../../../../packages/text-component/main';
import { quranText } from '../../services/quran_text_madina';
import { LineType, NewMadinahQuranTextService as madina } from '../../services/qurantext.service';
import { MushafPageView, PageFormat } from '../mushaf-viewer/base-mushaf-viewer.component';
import { RenderingStates } from '../mushaf-viewer/rendering_states';

export async function loadTextComponent(): Promise<void> {
  // Serve the package as installed, including its module-relative worker.
  const entry = new URL('assets/text-component/main.js', document.baseURI).href;
  await import(/* @vite-ignore */ entry);
}

interface TextOptions {
  fontScale: number;
  originalLines: boolean;
  tajweed: boolean;
  highlight: boolean;
}

// The source page is always the navigation unit. Only adjacent content lines
// may reflow together. Keep the original combining characters and CGJs.
function passages(page: number, originalLines: boolean) {
  const result: { text: string, type: LineType, line: number, ratio: number }[] = [];
  quranText[page].forEach((text, line) => {
    const { lineType: type, lineWidthRatio: ratio } = madina.getLineInfo(page, line);
    const last = result[result.length - 1];
    if (!originalLines && type === LineType.Content && last?.type === type) {
      last.text += ' ' + text;
    } else {
      result.push({ text, type, line, ratio });
    }
  });
  return result;
}

export class TextPageView implements MushafPageView {
  readonly id: number;
  renderingState = RenderingStates.INITIAL;
  private current?: HTMLElement;
  private pending?: HTMLElement;
  private height: number;

  constructor(readonly div: HTMLElement, private page: number, private viewport: PageFormat) {
    this.id = page + 1;
    this.height = viewport.height;
    this.update(viewport);
  }

  update(viewport: PageFormat, _restricted = false, duringZoom = false) {
    // Keep the measured height even after eviction, so passing a long page
    // doesn't move the pages below it. Scale the old image while zooming.
    this.height = Math.max(viewport.height, Math.round(this.height * viewport.height / this.viewport.height));
    this.viewport = viewport;
    this.div.style.width = viewport.width + 'px';
    this.div.style.height = this.height + 'px';
    if (this.current) {
      this.current.style.transform = 'scale(' + viewport.width / parseFloat(this.current.style.width) + ')';
    }
    if (!duringZoom) this.markStaleForRerender();
  }

  markStaleForRerender() {
    this.pending?.remove();
    this.pending = undefined;
    this.renderingState = RenderingStates.INITIAL;
  }

  // Disconnecting cancels obsolete element renders. The shared scheduler
  // will restart a cancelled page when it becomes visible again.
  pause() {
    if (this.renderingState === RenderingStates.RUNNING) this.markStaleForRerender();
  }
  resume() {}

  destroy() {
    this.markStaleForRerender();
    this.current?.remove();
    this.current = undefined;
    this.div.dataset.loaded = 'false';
  }

  async draw(options: TextOptions) {
    this.renderingState = RenderingStates.RUNNING;
    const sheet = document.createElement('article');
    this.pending = sheet;
    sheet.className = 'text-sheet';
    sheet.lang = 'ar';
    sheet.dir = 'rtl';
    sheet.style.visibility = 'hidden';
    sheet.style.width = this.viewport.width + 'px';
    // Match the WASM reader's 17,000-unit page with two 400-unit margins.
    sheet.style.fontSize = (this.viewport.width / 17) + 'px';
    sheet.classList.toggle('original-lines', options.originalLines);
    sheet.style.setProperty('--pitch', Math.max(1, options.fontScale) * 1.8 + 'em');
    const elements: TextComponent[] = [];
    for (const { text, type, line, ratio } of passages(this.page, options.originalLines)) {
      const title = type === LineType.Sura;
      const row = document.createElement(title ? 'h2' : 'div');
      row.dataset.line = String(line);
      if (this.page < 2 && line === 1) row.style.marginTop = '3em';
      const element = document.createElement('dk-text');
      element.textContent = text;
      // Keep the title inside the decorative frame at the largest scale.
      element.style.fontSize = (title ? Math.min(options.fontScale, 1) : options.fontScale) + 'em';
      element.toggleAttribute('tajweed', !title && options.tajweed);
      element.toggleAttribute('highlight-justification', !title && options.highlight);
      if (options.originalLines && (type === LineType.Content || ratio < 1)) {
        element.setAttribute('single-line', '');
        element.style.width = (ratio * 100) + '%';
      } else if (type === LineType.Content) {
        element.setAttribute('block', '');
      }
      elements.push(element);
      row.append(element);
      sheet.append(row);
    }
    this.div.append(sheet);
    try {
      await Promise.all(elements.map(element => element.drawText()));
    } catch (error) {
      if (this.pending !== sheet) return;
      // Leave the accessible source readable if the runtime fails.
      sheet.classList.add('plain-text');
      console.error('Could not render Madina page', this.id, error);
    }
    if (this.pending !== sheet) return;
    if (options.originalLines) {
      // Transparent canvas edges may overlap. Spend the page's vertical
      // padding only where actual ink would touch across two components.
      const gaps = elements.map((el, i) => i ? el.extraLeadingAfter(elements[i - 1]) : 0);
      const total = gaps.reduce((sum, gap) => sum + gap, 0);
      if (total) {
        sheet.style.paddingBlock = 'max(0px, calc(.15em - ' + total / 2 + 'px))';
        gaps.forEach((gap, i) => {
          if (gap) elements[i].parentElement.style.marginTop = gap + 'px';
        });
      }
    }
    this.height = Math.max(this.viewport.height, Math.ceil(sheet.getBoundingClientRect().height) + 2);
    this.div.style.height = this.height + 'px';
    this.current?.remove();
    this.current = sheet;
    this.pending = undefined;
    sheet.style.visibility = '';
    this.div.dataset.loaded = 'true';
    this.renderingState = RenderingStates.FINISHED;
  }
}
