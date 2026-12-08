import vm from 'node:vm';
import { parentPort, workerData } from 'node:worker_threads';

const { rawCode, tests } = workerData;

const wrapped = `
  const __challengeExports = (() => {
    ${rawCode}
    return {
      createRateLimiter: typeof createRateLimiter === 'function' ? createRateLimiter : undefined,
      createTTLCache: typeof createTTLCache === 'function' ? createTTLCache : undefined,
      runWithConcurrency: typeof runWithConcurrency === 'function' ? runWithConcurrency : undefined,
    };
  })();
`;

async function runAll() {
  const results = [];
  const noop = () => {};

  for (const tc of tests) {
    const start = Date.now();
    try {
      // Isolated VM context with string/wasm codegen disabled (blocks .constructor.constructor escape)
      const sandbox = Object.create(null);
      sandbox.setTimeout = setTimeout;
      sandbox.clearTimeout = clearTimeout;
      sandbox.console = Object.freeze({
        log: noop,
        warn: noop,
        error: noop,
        info: noop,
      });

      const context = vm.createContext(sandbox, {
        codeGeneration: { strings: false, wasm: false },
      });

      const script = new vm.Script(
        `${wrapped}; (async () => {\nconst { createRateLimiter, createTTLCache, runWithConcurrency } = __challengeExports;\n${tc.fnBody}\n})();`
      );
      const promise = script.runInContext(context, { timeout: 1000 });
      const detail = await Promise.race([
        promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Time Limit Exceeded (3000ms)')), 1500)
        ),
      ]);
      results.push({
        id: tc.id,
        name: tc.name,
        passed: true,
        durationMs: Math.max(1, Date.now() - start),
        detail: String(detail || 'Passed'),
        errorLocation: null,
      });
    } catch (err) {
      results.push({
        id: tc.id,
        name: tc.name,
        passed: false,
        durationMs: Math.max(1, Date.now() - start),
        detail: err?.message ? String(err.message) : String(err),
        errorLocation: null,
      });
    }
  }
  return results;
}

runAll()
  .then((results) => parentPort?.postMessage({ results }))
  .catch((err) =>
    parentPort?.postMessage({
      results: tests.map((tc) => ({
        id: tc.id,
        name: tc.name,
        passed: false,
        durationMs: 1,
        detail: err?.message ? String(err.message) : 'Execution error',
        errorLocation: null,
      })),
    })
  );
