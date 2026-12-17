import assert from 'node:assert/strict';
import { generateRoutesParallel } from '../route/routeGenerationPool.js';

const originalWorker = globalThis.Worker;
let workers, active, peak, failure;

class TestWorker {
  constructor(url, options) {
    assert(url.pathname.endsWith('/route/routeGenerationWorker.js'));
    assert.equal(options.type, 'module');
    this.number = workers.length;
    workers.push(this);
  }
  postMessage(message) {
    if (message.type === 'initialize') {
      assert.equal(message.threeUrl, 'test:three');
      queueMicrotask(() => {
        if (this.terminated) return;
        this.onmessage?.({ data: failure === 'initialize' && this.number === 1
          ? { error: 'Initialization failed' } : { ready: true } });
      });
      return;
    }
    active++;
    peak = Math.max(peak, active);
    if (failure === 'postMessage' && message.routeNumber === 2) throw new Error('Clone failed');
    this.timer = setTimeout(() => {
      active--;
      if (this.terminated) return;
      if (failure === 'runtime' && message.routeNumber === 2) {
        this.onerror?.({ message: 'Worker failed', preventDefault() {} });
      } else if (failure === 'message' && message.routeNumber === 2) {
        this.onmessageerror?.({});
      } else {
        this.onmessage?.({ data: {
          route: message.routeNumber === 3 ? null : { id: message.routeNumber, stopCount: message.stopCount },
        } });
      }
    }, message.routeNumber === 1 ? 40 : 5);
  }
  terminate() {
    this.terminated = true;
    clearTimeout(this.timer);
  }
}

globalThis.Worker = TestWorker;
const run = (requested, maxWorkers, mode = null) => {
  workers = [];
  active = peak = 0;
  failure = mode;
  const progress = [];
  const promise = generateRoutesParallel({}, requested, 4, {
    threeUrl: 'test:three', maxWorkers,
    onProgress: (completed, total) => progress.push([completed, total]),
  });
  return { promise, progress };
};

try {
  const { promise, progress } = run(8, 3);
  const routes = await promise;
  assert.equal(peak, 3, 'Start independent routes concurrently, with bounded CPU usage');
  assert.equal(workers.length, 3, 'Reuse workers for requests larger than the pool');
  assert.deepEqual(routes.map(route => route.id), [1, 2, 4, 5, 6, 7, 8], 'Keep request order and omit unsafe routes');
  assert(routes.every(route => route.stopCount === 4));
  assert.deepEqual(progress, Array.from({ length: 8 }, (_, i) => [i + 1, 8]));
  assert(workers.every(worker => worker.terminated));

  assert.equal((await run(1, 4).promise).length, 1);
  assert.equal(workers.length, 1);
  await run(5, 1).promise;
  assert.equal(peak, 1, 'One-core configuration remains supported');
  assert.deepEqual(await run(0, 3).promise, []);
  assert.equal(workers.length, 0);

  for (const mode of ['initialize', 'runtime', 'message', 'postMessage']) {
    await assert.rejects(run(8, 3, mode).promise);
    assert(workers.every(worker => worker.terminated), `${mode}: cancel every worker on failure`);
  }
  assert.equal((await run(2, 2).promise).length, 2, 'A later generation can succeed after failure');
  console.log('PASS: index6 runs routes concurrently, bounds/reuses workers, keeps result order, reports completed routes and cleans up on success/failure.');
} finally {
  if (originalWorker === undefined) delete globalThis.Worker;
  else globalThis.Worker = originalWorker;
}
