import renderer from './renderer.js';
import { expansionTargets, justificationShare } from './inline-spacing.js';
import { unitsPerEm } from './render-text.js';

const inlineSafetyPx = 1;
const inkPadding = new WeakMap();
// Inline elements share a changing first-line measure. Only measure the
// next element once the preceding render in that paragraph has committed.
const inlineJobs = new WeakMap();
const enabled = (element, name) => element.hasAttribute(name) && element.getAttribute(name) !== 'false';

function containingBlock(element) {
  let parent = element.parentElement;
  while (parent && ['inline', 'contents'].includes(getComputedStyle(parent).display)) {
    parent = parent.parentElement;
  }
  return parent ?? element.getRootNode().host ?? document.documentElement;
}

function contentBox(element) {
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  const left = rect.left + element.clientLeft + parseFloat(style.paddingLeft);
  const width = parseFloat(style.width) - (style.boxSizing === 'border-box'
    ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
      + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth)
    : 0);
  return { left, width, rtl: style.direction === 'rtl', centered: style.textAlign === 'center' };
}

// Isolate the prefix with a temporary line break. Keep the rendered lines
// in flow so measuring cannot collapse the page and reset its scroll position.
function measure(output, container, inline, fontSize) {
  const box = contentBox(container);
  let remaining = box.width;
  if (inline) {
    const marker = document.createElement('span');
    marker.style.display = 'inline-block';
    const br = document.createElement('br');
    output.prepend(marker, br);
    // Adding a line can show a scrollbar, moving or narrowing the
    // paragraph. Measure the prefix relative to the probe's own content box,
    // then subtract it from the original width used for continuation lines.
    const probeBox = contentBox(container);
    const x = marker.getBoundingClientRect().left - probeBox.left;
    const distance = probeBox.rtl ? probeBox.width - x : x;
    // In a centered row the marker sits half a prefix beyond the midpoint.
    const occupied = probeBox.centered ? Math.max(0, 2 * distance - probeBox.width) : distance;
    remaining = box.width - occupied;
    marker.remove();
    br.remove();
  }
  const units = px => Math.floor(px * unitsPerEm / fontSize);
  const lineWidth = units(box.width);
  // A fractional overflow moves the entire canvas below the preceding prose.
  // Reserve one CSS pixel before fitting only the partially occupied row.
  const firstWidth = inline && remaining < box.width
    ? Math.max(0, units(remaining - inlineSafetyPx))
    : lineWidth;
  // An overhang beyond a flush viewport edge creates a horizontal scrollbar.
  // Reserve one physical pixel for rounding the canvas bitmap up.
  const dpr = window.devicePixelRatio;
  const edge = Math.min(box.left, document.documentElement.clientWidth - box.left - box.width);
  const pad = Math.max(0, Math.min(Math.ceil(0.16 * fontSize * dpr), Math.floor(edge * dpr) - 1));
  return { firstWidth, lineWidth, pad, boxWidth: box.width };
}

// Show completed renders while the user drags either size control. Keep
// the worker’s actual glyph proportions at each font size. Changes to the
// text, rendering options or device scale still invalidate a pending reply.
function canPreview(previous, next) {
  if (!next) return false;
  if (previous.size === next.size && previous.boxWidth === next.boxWidth) return false;
  return Object.keys(previous).every(key =>
    key === 'size' || key === 'firstWidth' || key === 'lineWidth' ||
    key === 'boxWidth' || key === 'pad' || previous[key] === next[key]);
}

function sizeLine(canvas, cssWidth, planned, size, boxWidth) {
  // Make full rows follow the containing block between worker replies.
  // At the measured width this resolves to the exact bitmap size. The
  // first row retains the space occupied by the surrounding prose.
  canvas.style.width = cssWidth + 'px';
  canvas.style.maxWidth = '';
  if (planned) {
    // A short final line may shrink to fit but must not expand into the prose.
    const spare = planned.scaleX === undefined ? Math.max(0, planned.capacity - planned.width) * size / unitsPerEm : 0;
    const property = spare ? 'maxWidth' : 'width';
    canvas.style[property] = `calc(100% + ${cssWidth + spare - boxWidth}px)`;
  }
}

function displayLine(line, index, { dpr, pad, boxWidth, size }, planned) {
  const { advance, cssWidth, baseline, extraAbove, extraBelow } = line;
  let canvas = line.canvas;
  if (!(canvas instanceof HTMLCanvasElement)) {
    canvas = document.createElement('canvas');
    canvas.width = line.canvas.width;
    canvas.height = line.canvas.height;
    // Keep a 2D context so separateInk can read the overlapping strips.
    if (canvas.width && canvas.height) canvas.getContext('2d').drawImage(line.canvas, 0, 0);
  }
  inkPadding.set(canvas, { top: line.clearTop, bottom: line.clearBottom, baseline });
  sizeLine(canvas, cssWidth, planned, size, boxWidth);
  // Let the transparent extensions share space between baselines. Keep
  // the outer edges inside the paragraph, clear of surrounding prose.
  canvas.style.height = canvas.height / dpr + 'px';
  canvas.style.marginLeft = -pad / dpr + 'px';
  canvas.style.marginRight = advance - cssWidth + pad / dpr + 'px';
  canvas.style.marginTop = (index ? -extraAbove / dpr : 0) + 'px';
  canvas.style.marginBottom = -extraBelow / dpr + 'px';
  canvas.style.verticalAlign = baseline - (canvas.height - extraBelow) / dpr + 'px';
  return canvas;
}

// Only the strips shared by the two canvases can contain touching ink.
function extraLeading(upper, lower) {
  if (!upper || !lower) return 0;
  const dpr = window.devicePixelRatio;
  const above = upper.getBoundingClientRect(), below = lower.getBoundingClientRect();
  const height = Math.min(upper.height, lower.height, Math.ceil((above.bottom - below.top) * dpr));
  if (height <= 0) return 0;
  // When the shaped bounds already leave a blank pixel between the two
  // lines, avoid synchronously reading either bitmap back from the GPU.
  if (inkPadding.get(upper)?.bottom + inkPadding.get(lower)?.top >= height + 1) return 0;
  const offset = Math.round((below.left - above.left) * dpr);
  const width = lower.width;
  const a = upper.getContext('2d').getImageData(offset, upper.height - height, width, height).data;
  const b = lower.getContext('2d').getImageData(0, 0, width, height).data;
  let clearance = 0;
  for (let x = 0; x < width; x++) {
    // Find the lowest ink above and the highest ink below this column.
    // A one-pixel gap keeps antialiased strokes from touching.
    let bottom = height - 1;
    while (bottom >= 0 && !a[(bottom * width + x) * 4 + 3]) bottom--;
    if (bottom < 0) continue;
    let top = 0;
    while (top < height && !b[(top * width + x) * 4 + 3]) top++;
    if (top < height) clearance = Math.max(clearance, bottom - top + 2);
  }
  return clearance / dpr;
}

function separateInk(canvases) {
  // Read all positions before adjusting any margins.
  const gaps = canvases.map((lower, i) => extraLeading(canvases[i - 1], lower));
  gaps.forEach((gap, i) => {
    const style = canvases[i].style;
    if (gap > 0) style.marginTop = parseFloat(style.marginTop) + gap + 'px';
  });
}

class TextComponent extends HTMLElement {
  #output;
  #ending;
  #source;
  #container;
  #frame;
  #lastKey;
  #drawing;
  #revision = 0;
  #observedWidth;
  #resize = new ResizeObserver(entries => {
    let changed = false;
    for (const entry of entries) {
      if (entry.target === this.#source) changed = true;
      else if (entry.target === this.#container && this.#observedWidth !== entry.contentRect.width) {
        this.#observedWidth = entry.contentRect.width;
        changed = true;
      }
    }
    if (changed) this.#schedule();
  });
  #changes = new MutationObserver(() => this.#schedule());
  #schedule = () => {
    ++this.#revision;
    if (!this.isConnected || this.#frame || !this.renderer) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = null;
      this.drawText().catch(error => console.error('Unable to render Madina', error));
    });
  };
  #precedingLayout = ({ target }) => {
    // Shadow DOM updates are invisible to the paragraph's MutationObserver.
    // A previous inline can change width without changing paragraph height.
    if (target !== this && (this.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_PRECEDING)
        && !this.#drawing) this.#schedule();
  };

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>
      :host { display: inline; }
      :host([block]), :host([single-line]:not([single-line="false"])) { display: block; }
      .block { display: block; direction: rtl; text-align: right; }
      .source { position: absolute; left: 0; width: 1em; height: 1px; overflow: hidden;
                clip-path: inset(50%); white-space: nowrap; }
      canvas { display: inline-block; }
    </style><span><slot></slot></span><span aria-hidden="true"></span>`;
    this.#source = shadow.querySelector('span');
    this.#output = shadow.lastElementChild;
  }

  connectedCallback() {
    renderer.promise.then(shaper => {
      if (!this.isConnected) return;
      this.renderer = shaper;
      this.#resize.observe(this.#source); // Its width tracks the inherited em.
      window.addEventListener('resize', this.#schedule);
      document.fonts.addEventListener('loadingdone', this.#schedule);
      this.#schedule();
    }).catch(error => console.error('Unable to load Madina', error));
  }

  disconnectedCallback() {
    ++this.#revision;
    cancelAnimationFrame(this.#frame);
    this.#container?.removeEventListener('dk-layout', this.#precedingLayout, true);
    this.#frame = this.#container = this.#lastKey = this.#ending = this.layout = null;
    this.#output.replaceChildren();
    this.#source.className = '';
    this.#changes.disconnect();
    this.#resize.disconnect();
    window.removeEventListener('resize', this.#schedule);
    document.fonts.removeEventListener('loadingdone', this.#schedule);
  }

  #observe(container) {
    if (container === this.#container) return;
    if (this.#container) {
      this.#resize.unobserve(this.#container);
      this.#container.removeEventListener('dk-layout', this.#precedingLayout, true);
    }
    this.#container = container;
    this.#observedWidth = undefined;
    if (container !== this) container.addEventListener('dk-layout', this.#precedingLayout, true);
    this.#resize.observe(container);
    // The preceding prose can change without changing the block's width.
    this.#changes.disconnect();
    this.#changes.observe(container, {
      childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['style', 'class', 'dir', 'block', 'single-line', 'justify-last', 'tajweed',
                        'highlight-justification', 'hidden'],
    });
  }

  #measure() {
    // This measurement includes any update queued for the next frame.
    if (this.#frame) cancelAnimationFrame(this.#frame);
    this.#frame = null;
    const style = getComputedStyle(this);
    const inline = style.display === 'inline';
    const container = inline ? containingBlock(this) : this;
    this.#observe(container);
    const size = parseFloat(style.fontSize);
    if (!size || !container.getClientRects().length) return;
    const text = this.textContent.replace(/[ \t\n\r\f]+/g, ' ').replace(/^ | $/g, '');
    const tajweed = enabled(this, 'tajweed');
    const highlightColor = enabled(this, 'highlight-justification')
      ? style.getPropertyValue('--dk-justification-color').trim() || '#e00080'
      : undefined;
    const justifyLast = enabled(this, 'justify-last');
    const singleLine = enabled(this, 'single-line');
    const color = style.color;
    // Keep the source visible until the worker returns the first bitmap.
    const previous = this.#source.className;
    this.#source.className = 'source';
    this.#output.className = inline ? '' : 'block';
    try {
      const dimensions = measure(this.#output, container, inline, size);
      if (!(dimensions.lineWidth > 0)) return;
      // A fixed edition may know the exact target before CSS subpixel rounding.
      // Never let a stale hint override an actual resize.
      if (singleLine) {
        const target = Number(style.getPropertyValue('--dk-line-width'));
        if (Number.isSafeInteger(target) && target > 0 &&
            Math.abs(target * size / unitsPerEm - dimensions.boxWidth) < 0.1) {
          dimensions.lineWidth = dimensions.firstWidth = target;
        }
      }
      // A direct draw can measure the new width before ResizeObserver
      // delivers it. Avoid invalidating the same in-flight layout again.
      this.#observedWidth = dimensions.boxWidth;
      return { text, inline, ...dimensions, size, color, highlightColor,
        dpr: window.devicePixelRatio, tajweed, justifyLast, singleLine };
    } finally {
      this.#source.className = previous;
    }
  }

  get firstBaseline() {
    const canvas = this.#output.querySelector('canvas');
    return canvas ? canvas.getBoundingClientRect().top - this.getBoundingClientRect().top +
      inkPadding.get(canvas).baseline : 0;
  }

  extraLeadingAfter(previous) {
    return extraLeading(previous.#output.lastElementChild, this.#output.querySelector('canvas'));
  }

  drawText() {
    ++this.#revision;
    if (this.#drawing) return this.#drawing;
    const parent = this.isConnected && getComputedStyle(this).display === 'inline' && containingBlock(this);
    const prior = parent && inlineJobs.get(parent);
    if (parent && parent.contains(this) && justificationShare(parent)) {
      return this.#justifyParagraph(parent, prior);
    }
    const draw = () => this.#draw();
    const pending = prior ? prior.then(draw, draw) : draw();
    const job = pending.finally(() => {
      if (parent && inlineJobs.get(parent) === job) inlineJobs.delete(parent);
      if (this.#drawing === job) this.#drawing = null;
    }).then(plan => {
      if (plan && this.isConnected) this.dispatchEvent(new CustomEvent('dk-layout', { detail: plan }));
    });
    if (parent) inlineJobs.set(parent, job);
    this.#drawing = job;
    return job;
  }

  // Finish every natural inline placement in document order before asking
  // the browser how much it expanded the prose. Publish only settled plans.
  #justifyParagraph(parent, prior) {
    const members = [...parent.querySelectorAll('dk-text,dk-ayah')].filter(el =>
      el instanceof TextComponent && getComputedStyle(el).display === 'inline' && containingBlock(el) === parent);
    const previous = members.map(el => el.layout);
    const draw = async () => {
      while (parent.isConnected) {
        // Restore the original advances before measuring the prefix of
        // any following quotation. Never compound a previous expansion.
        for (const el of members) {
          const base = el.#ending;
          if (base && el.layout !== base.plan) {
            el.#output.lastElementChild.replaceWith(base.canvas);
            el.layout = base.plan;
          }
        }
        const revisions = [];
        const stale = () => members.some((el, i) => el.#revision !== revisions[i]);
        for (const el of members) {
          // Later siblings have not been measured yet. Notifications that
          // arrived while waiting for their prefix are already accounted for.
          revisions.push(el.#revision);
          await el.#draw(true);
        }
        if (stale()) continue;
        const entries = members.flatMap(el => el.#ending ? [{ el, ...el.#ending }] : []);
        const sameRows = expansionTargets(parent, entries);
        const candidates = entries.filter(entry => entry.target);
        if (!candidates.length) return;
        await Promise.all(candidates.map(entry => entry.el.#refit(entry)));
        if (stale()) continue;

        const fitted = candidates.filter(entry => entry.replacement);
        if (!fitted.length) return;

        // Browser font metrics can differ from the space estimate. If
        // fitting introduced another fragment, retain the original layout.
        const range = document.createRange();
        range.selectNodeContents(parent);
        const fragments = range.getClientRects().length;
        for (const { canvas, replacement } of fitted) canvas.replaceWith(replacement.canvas);
        if (fragments !== range.getClientRects().length || !sameRows()) {
          for (const { canvas, replacement } of fitted) replacement.canvas.replaceWith(canvas);
          return;
        }
        for (const { el, above, replacement } of fitted) {
          if (above && !replacement.checked) {
            separateInk([above, replacement.canvas]);
            replacement.checked = true;
          }
          el.layout = replacement.plan;
        }
        return;
      }
    };
    // Coalesce sibling drawText() calls made in the same turn.
    const pending = Promise.resolve(prior).then(draw, draw);
    const job = pending.then(() => {
      members.forEach((el, i) => {
        if (el.isConnected && el.layout && el.layout !== previous[i])
          el.dispatchEvent(new CustomEvent('dk-layout', { detail: el.layout }));
      });
    }).finally(() => {
      if (inlineJobs.get(parent) === job) inlineJobs.delete(parent);
      for (const el of members) if (el.#drawing === job) el.#drawing = null;
    });
    inlineJobs.set(parent, job);
    for (const el of members) el.#drawing = job;
    return job;
  }

  async #refit(entry) {
    const { line, target, options, plan } = entry;
    const base = this.#ending;
    if (base.cachedTarget === target) {
      entry.replacement = base.cached;
      return;
    }
    const preceding = options.tajweed && plan.lines.length > 1 ? plan.lines.slice(0, -1) : undefined;
    const result = await this.renderer.render({ ...options, text: line.text, preceding,
      firstWidth: target, lineWidth: target, singleLine: true });
    try {
      const fitted = result.plan.lines.at(-1);
      base.cachedTarget = target;
      base.cached = null;
      // A shared line may leave unused space to CSS. Do not scale the
      // lettering or trade an overwide prose space for an overwide Quran space.
      if (fitted.scaleX !== 1 || fitted.spaceWidth > 260) return;
      const last = { ...line, ...fitted, start: line.start, end: line.end };
      const index = plan.lines.length - 1;
      const canvas = displayLine(result.lines.at(-1), index, options, last);
      base.cached = entry.replacement = { canvas,
        plan: { ...plan, lines: [...plan.lines.slice(0, index), last] } };
    } finally {
      for (const line of result.lines) line.canvas.close?.();
    }
  }

  // A natural, unbroken quotation has the same pixels at every width
  // where it still fits. Only the responsive CSS limit and plan change.
  #reuseNatural(options) {
    const base = this.#ending;
    if (!base || base.above || base.plan.startsOnNewLine || base.line.fallback ||
        base.line.scaleX !== undefined || base.line.width > base.line.capacity ||
        base.line.width > options.firstWidth) return false;
    if (!Object.keys(options).every(key => key === 'firstWidth' || key === 'lineWidth' ||
        key === 'boxWidth' || options[key] === base.options[key])) return false;
    const line = { ...base.line, capacity: options.firstWidth };
    const plan = { ...base.plan, lines: [line] };
    const { canvas, cssWidth, size } = base;
    sizeLine(canvas, cssWidth, line, size, options.boxWidth);
    this.#ending = { canvas, cssWidth, options, size, line, plan };
    this.layout = plan;
    return true;
  }

  async #draw(shared = false) {
    if (!this.isConnected) return;
    try {
      this.renderer = await renderer.promise;
      // At most one outstanding job per element. If inputs change during a
      // render, skip intermediate sizes and measure the latest state once.
      while (this.isConnected) {
        const revision = this.#revision;
        const options = this.#measure();
        if (!options) return;
        const key = (shared ? 'shared:' : '') + JSON.stringify(options);
        if (key === this.#lastKey) return;
        if (shared && this.#reuseNatural(options)) {
          this.#lastKey = key;
          return this.layout;
        }
        const { plan, lines } = await this.renderer.render(options);
        try {
          if (!this.isConnected) return;
          const latest = revision === this.#revision ? options : this.#measure();
          const preview = latest !== options && JSON.stringify(latest) !== JSON.stringify(options);
          if (preview && !canPreview(options, latest)) continue;
          const fragment = document.createDocumentFragment();
          if (plan?.startsOnNewLine) fragment.append(document.createElement('br'));
          const canvases = lines.map((line, index) => {
            const canvas = displayLine(line, index, options, plan?.lines[index]);
            if (index) fragment.append(document.createElement('br'));
            fragment.append(canvas);
            return canvas;
          });
          this.#source.className = 'source';
          this.#output.replaceChildren(fragment);
          if (canvases.length > 1) separateInk(canvases);
          this.#ending = null;
          if (preview) {
            // Only publish the plan when it describes the actual paragraph.
            this.#lastKey = null;
            continue;
          }
          this.#ending = shared && !options.justifyLast && !options.singleLine && canvases.length ?
            { canvas: canvases.at(-1), above: canvases.at(-2), cssWidth: lines.at(-1).cssWidth,
              options, size: options.size, line: plan.lines.at(-1), plan } : null;
          this.#lastKey = key;
          this.layout = plan;
          return plan;
        } finally {
          for (const line of lines) line.canvas.close?.();
        }
      }
    } catch (error) {
      this.#lastKey = this.#ending = this.layout = null;
      this.#output.replaceChildren();
      this.#source.className = '';
      throw error;
    }
  }
}

customElements.define('dk-text', TextComponent);
customElements.define('dk-ayah', class extends TextComponent {});
export default TextComponent;
