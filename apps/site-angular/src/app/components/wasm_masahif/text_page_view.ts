import type TextComponent from '../../../../../../packages/text-component/main';
import { LineType, QuranTextService } from '../../services/qurantext.service';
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
function passages(edition: QuranTextService, page: number, originalLines: boolean) {
  const result: { text: string, type: LineType, line: number, ratio: number, gapBefore: number }[] = [];
  edition.quranText[page].forEach((text, line) => {
    const { lineType: type, lineWidthRatio: ratio, gapBefore } = edition.getLineInfo(page, line);
    const last = result[result.length - 1];
    if (!originalLines && !gapBefore && type === LineType.Content && last?.type === type) {
      last.text += ' ' + text;
    } else {
      result.push({ text, type, line, ratio, gapBefore });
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

  constructor(readonly div: HTMLElement, private page: number, private viewport: PageFormat,
              private edition: QuranTextService) {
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

  setEdition(edition: QuranTextService) {
    this.edition = edition;
    this.markStaleForRerender();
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
    const { pageWidth, leftMargin, rightMargin, topSpace, lineSpacing } = this.edition.geometry;
    const unit = this.viewport.width / pageWidth;
    const full = pageWidth - leftMargin - rightMargin;
    const pitch = lineSpacing * Math.max(1, options.fontScale);
    // Keep the first baseline inside the page when the user enlarges the font.
    const baseline = pitch / 2 + 350 * options.fontScale;
    const top = Math.max(0, topSpace - baseline) * unit;
    sheet.style.fontSize = (unit * 1000) + 'px';
    sheet.style.padding = top + 'px ' + rightMargin * unit + 'px 0 ' + leftMargin * unit + 'px';
    sheet.classList.toggle('original-lines', options.originalLines);
    sheet.style.setProperty('--pitch', pitch * unit + 'px');
    // Signed interval changes were measured for the fixed, 100% proof.
    // Reflow and other font sizes require independent collision checks.
    const useProof = options.originalLines && options.fontScale === 1 && this.edition.adaptiveInterline;
    const elements: TextComponent[] = [];
    const baselines: number[] = [];
    let nextBaseline = top + baseline * unit;
    for (const { text, type, line, ratio, gapBefore } of passages(this.edition, this.page, options.originalLines)) {
      const title = type === LineType.Sura;
      const row = document.createElement(title ? 'h2' : 'div');
      row.dataset.line = String(line);
      if (gapBefore) row.style.marginTop = gapBefore * unit + 'px';
      const delta = useProof ? this.edition.getLineInfo(this.page, line).spacingChange : 0;
      nextBaseline += (gapBefore + delta) * unit;
      baselines.push(nextBaseline);
      nextBaseline += pitch * unit;
      const element = document.createElement('dk-text');
      element.textContent = text;
      // Keep the title inside the decorative frame at the largest scale.
      element.style.fontSize = (title ? Math.min(options.fontScale, 1) : options.fontScale) + 'em';
      element.toggleAttribute('tajweed', !title && options.tajweed);
      element.toggleAttribute('highlight-justification', !title && options.highlight);
      if (options.originalLines && (type === LineType.Content || ratio < 1)) {
        element.setAttribute('single-line', '');
        element.style.width = (ratio * 100) + '%';
        // CSS rounds both margins and each percentage width independently.
        element.style.setProperty('--dk-line-width', String(Math.round(full * ratio / options.fontScale)));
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
    if (options.originalLines && !sheet.classList.contains('plain-text')) {
      // Anchor to the sheet so CSS rounding of the pitch cannot accumulate
      // across rows. Ink padding above tall marks also varies between lines.
      const origin = sheet.getBoundingClientRect().top;
      const offsets = elements.map((el, i) => origin + baselines[i] -
        el.getBoundingClientRect().top - el.firstBaseline);
      offsets.forEach((offset, i) => {
        elements[i].parentElement.style.setProperty('--baseline-offset', offset + 'px');
      });
      // Never apply a second correction to the native proof.
      if (!useProof) {
        const gaps = elements.map((el, i) => i ? el.extraLeadingAfter(elements[i - 1]) : 0);
        gaps.forEach((gap, i) => {
          const row = elements[i].parentElement;
          if (gap) row.style.marginTop = ((parseFloat(row.style.marginTop) || 0) + gap) + 'px';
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
