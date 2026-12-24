// Resource Timing entries are local to the worker. Report them to the
// loading test on render requests without adding a production diagnostics API.
import '../core/text.worker.js';

self.addEventListener('message', ({ data }) => {
  if (data.id) self.postMessage({ resources: performance.getEntriesByType('resource').map(e => e.name) });
});
