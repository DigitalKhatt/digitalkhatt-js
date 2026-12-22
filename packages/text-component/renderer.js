import { load, prepare } from './load.js';
import { renderText } from './render-text.js';
import { costSettings } from './line-cost.js';

let madina, costs;

// All elements share one font and planner. Configure it before the first render.
export function configureLineCosts(data) {
  if (madina) throw new Error('Configure line costs before connecting dk-text');
  costs = costSettings(data);
}

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function localRenderer(prepared) {
  const engine = await load(prepared);
  return { mode: 'local', render: options => renderText(engine, options, createCanvas) };
}

function workerRenderer(worker, preparation) {
  return new Promise((resolve, reject) => {
    preparation.then(data => worker.postMessage(data)).catch(error => {
      worker.terminate();
      if (error.name === 'DataCloneError') resolve(null);
      else reject(error);
    });
    let ready = false;
    let nextId = 0;
    const pending = new Map();
    const render = options => new Promise((accept, fail) => {
      const id = ++nextId;
      worker.postMessage({ id, options });
      pending.set(id, { accept, fail });
    });

    worker.onmessage = ({ data }) => {
      if (data.type === 'unsupported') {
        worker.terminate();
        resolve(null);
      } else if (data.type === 'failed') {
        worker.terminate();
        reject(new Error(data.error));
      } else if (data.type === 'ready') {
        ready = true;
        resolve({ mode: 'worker', render });
      } else {
        const request = pending.get(data.id);
        pending.delete(data.id);
        if (data.error) request.fail(new Error(data.error));
        else request.accept(data);
      }
    };
    worker.onerror = worker.onmessageerror = event => {
      worker.terminate();
      // A browser can expose Worker but reject module workers or block
      // the script through CSP. Font initialization failures arrive above.
      if (!ready) {
        event.preventDefault();
        resolve(null);
        return;
      }
      const error = new Error(event.message || 'Madina worker stopped');
      for (const request of pending.values()) request.fail(error);
      pending.clear();
      madina = undefined;
    };
  });
}

async function start() {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return localRenderer(await prepare(costs));
  let worker;
  try {
    worker = new Worker(new URL('./text.worker.js', import.meta.url),
      { type: 'module', name: 'dk-text' });
  } catch {
    return localRenderer(await prepare(costs));
  }
  const preparation = prepare(costs);
  const renderer = await workerRenderer(worker, preparation);
  return renderer ?? localRenderer(await preparation);
}

export default {
  // Concurrent elements share one engine, created on the first connection.
  get promise() {
    return madina ??= start().catch(error => {
      madina = undefined;
      throw error;
    });
  },
};
