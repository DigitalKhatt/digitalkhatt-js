import { load } from './load.js';
import { renderText } from './render-text.js';

const createCanvas = (width, height) => new OffscreenCanvas(width, height);

async function start(prepared) {
  if (typeof OffscreenCanvas === 'undefined' || !OffscreenCanvas.prototype.transferToImageBitmap ||
      !createCanvas(1, 1).getContext('2d')) {
    self.postMessage({ type: 'unsupported' });
    return;
  }
  const engine = await load(prepared);
  self.onmessage = ({ data: { id, options } }) => {
    const bitmaps = [];
    try {
      const { plan, lines } = renderText(engine, options, createCanvas);
      for (const line of lines) {
        line.canvas = line.canvas.transferToImageBitmap();
        bitmaps.push(line.canvas);
      }
      self.postMessage({ id, plan, lines }, bitmaps);
    } catch (error) {
      for (const bitmap of bitmaps) bitmap.close();
      self.postMessage({ id, error: String(error) });
    }
  };
  self.postMessage({ type: 'ready' });
}

self.onmessage = ({ data }) => start(data).catch(error => self.postMessage({ type: 'failed', error: String(error) }));
