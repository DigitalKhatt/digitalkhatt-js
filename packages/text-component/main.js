export { configureGlyphPolicy } from './renderer.js';
import renderer from './renderer.js';
import { unitsPerEm } from './render-text.js';

const inlineSafetyPx = 1;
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

// Measure with a zero-width inline box. Isolate the prefix from following
// prose while measuring, then replace the probe in the same animation frame.
function measure(output, container, inline, fontSize) {
  const box = contentBox(container);
  let remaining = box.width;
  if (inline) {
    const marker = document.createElement('span');
    marker.style.display = 'inline-block';
    const previous = Array.from(output.childNodes);
    output.replaceChildren(marker, document.createElement('br'));
    // Removing the canvases can hide a scrollbar, moving or widening the
    // paragraph. Measure the prefix relative to the probe's own content box,
    // then subtract it from the original width used for continuation lines.
    const probeBox = contentBox(container);
    const x = marker.getBoundingClientRect().left - probeBox.left;
    const distance = probeBox.rtl ? probeBox.width - x : x;
    // In a centered row the marker sits half a prefix beyond the midpoint.
    const occupied = probeBox.centered ? Math.max(0, 2 * distance - probeBox.width) : distance;
    remaining = box.width - occupied;
    output.replaceChildren(...previous);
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
  // Make full rows follow the containing block between worker replies.
  // At the measured width this resolves to the exact bitmap size. The
  // first row retains the space occupied by the surrounding prose.
  canvas.style.width = cssWidth + 'px';
  if (planned) {
    // A short final line may shrink to fit but must not expand into the prose.
    const spare = planned.scaleX === undefined ? Math.max(0, planned.capacity - planned.width) * size / unitsPerEm : 0;
    const property = spare ? 'maxWidth' : 'width';
    canvas.style[property] = `calc(100% + ${cssWidth + spare - boxWidth}px)`;
  }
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
    this.#frame = this.#container = this.#lastKey = this.layout = null;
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
                        'spaces-first', 'highlight-justification', 'policy', 'planner', 'hidden'],
    });
  }

  #measure() {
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
    const spacesFirst = enabled(this, 'spaces-first');
    const policy = this.getAttribute('policy') === 'experimental' ? 'experimental' : 'glyph';
    const planner = this.getAttribute('planner') === 'cpp' ? 'cpp' : 'hybrid';
    // Keep the source visible until the worker returns the first bitmap.
    const previous = this.#source.className;
    this.#source.className = 'source';
    this.#output.className = inline ? '' : 'block';
    try {
      const dimensions = measure(this.#output, container, inline, size);
      if (!(dimensions.lineWidth > 0)) return;
      return { text, inline, ...dimensions, size, color: style.color, highlightColor,
        dpr: window.devicePixelRatio, tajweed, justifyLast, singleLine, spacesFirst, policy, planner };
    } finally {
      this.#source.className = previous;
    }
  }

  extraLeadingAfter(previous) {
    return extraLeading(previous.#output.lastElementChild, this.#output.querySelector('canvas'));
  }

  drawText() {
    ++this.#revision;
    if (this.#drawing) return this.#drawing;
    const parent = this.isConnected && getComputedStyle(this).display === 'inline' && containingBlock(this);
    const prior = parent && inlineJobs.get(parent);
    const draw = () => this.#draw();
    const pending = prior ? prior.then(draw, draw) : draw();
    this.#drawing = pending.finally(() => {
      if (parent && inlineJobs.get(parent) === this.#drawing) inlineJobs.delete(parent);
      this.#drawing = null;
    }).then(plan => {
      if (plan && this.isConnected) this.dispatchEvent(new CustomEvent('dk-layout', { detail: plan }));
    });
    if (parent) inlineJobs.set(parent, this.#drawing);
    return this.#drawing;
  }

  async #draw() {
    if (!this.isConnected) return;
    try {
      this.renderer = await renderer.promise;
      // At most one outstanding job per element. If inputs change during a
      // render, skip intermediate sizes and measure the latest state once.
      while (this.isConnected) {
        const revision = this.#revision;
        const options = this.#measure();
        if (!options) return;
        const key = JSON.stringify(options);
        if (key === this.#lastKey) return;
        const { plan, lines } = await this.renderer.render(options);
        try {
          if (!this.isConnected) return;
          const latest = revision === this.#revision ? options : this.#measure();
          const preview = latest !== options && JSON.stringify(latest) !== key;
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
          if (preview) {
            // Only publish the plan when it describes the actual paragraph.
            this.#lastKey = null;
            continue;
          }
          this.#lastKey = key;
          this.layout = plan;
          return plan;
        } finally {
          for (const line of lines) line.canvas.close?.();
        }
      }
    } catch (error) {
      this.#lastKey = this.layout = null;
      this.#output.replaceChildren();
      this.#source.className = '';
      throw error;
    }
  }
}

customElements.define('dk-text', TextComponent);
customElements.define('dk-ayah', class extends TextComponent {});
export default TextComponent;
