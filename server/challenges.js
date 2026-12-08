export const CHALLENGES = [
  {
    round: 1,
    filename: 'rateLimiter.js',
    title: 'Challenge #01: Distributed Token-Bucket Rate Limiter',
    specSummary:
      'Fix burst boundary checks, zero/negative cost handling, and token capacity clamping so all 5 unit tests pass.',
    starterCode: `/**
 * ERGONS // CHALLENGE #01: Distributed Token-Bucket Rate Limiter
 * Objective: Ensure burst safety, accurate refill math & retryAfter.
 */
function createRateLimiter({ capacity = 5, refillPerSec = 1 } = {}) {
  const buckets = new Map();

  return function checkLimit(clientId, now = Date.now(), cost = 1) {
    if (!clientId || cost < 0) {
      throw new Error("INVALID_OPERATIVE_KEY");
    }

    const bucket = buckets.get(clientId) ?? {
      tokens: capacity,
      lastRefill: now,
    };

    const elapsedSec = Math.max(0, (now - bucket.lastRefill) / 1000);
    const refilled = elapsedSec * refillPerSec;
    bucket.tokens = Math.min(capacity, bucket.tokens + refilled);
    bucket.lastRefill = now;

    // [BUG] Boundary <= rejects exact-capacity requests
    if (bucket.tokens <= cost) {
      const deficit = cost - bucket.tokens;
      const retryAfterMs = Math.ceil((deficit / refillPerSec) * 1000);
      buckets.set(clientId, bucket);
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    bucket.tokens -= cost;
    buckets.set(clientId, bucket);
    return { allowed: true, remaining: Math.floor(bucket.tokens), retryAfterMs: 0 };
  };
}`,
    tests: [
      {
        id: 'T-01',
        name: 'allows initial burst up to capacity',
        fnBody: `
          const limiter = createRateLimiter({ capacity: 5, refillPerSec: 1 });
          for (let i = 0; i < 5; i++) {
            const res = limiter("u1", 1000, 1);
            if (!res.allowed) throw new Error("Expected allowed=true on token " + (i + 1));
          }
          return "Allowed all 5 initial burst requests";
        `,
      },
      {
        id: 'T-02',
        name: 'blocks request when tokens exhausted',
        fnBody: `
          const limiter = createRateLimiter({ capacity: 2, refillPerSec: 1 });
          limiter("u2", 1000, 1);
          limiter("u2", 1000, 1);
          const blocked = limiter("u2", 1000, 1);
          if (blocked.allowed !== false || blocked.retryAfterMs !== 1000) {
            throw new Error("Expected blocked with retryAfterMs=1000, got " + JSON.stringify(blocked));
          }
          return "Returned { allowed: false, retryAfterMs: 1000 }";
        `,
      },
      {
        id: 'T-03',
        name: 'refills tokens linearly over elapsed seconds',
        fnBody: `
          const limiter = createRateLimiter({ capacity: 5, refillPerSec: 2 });
          limiter("u3", 0, 5);
          const res = limiter("u3", 1000, 2);
          if (!res.allowed) throw new Error("Expected 2 tokens refilled after 1000ms");
          return "Refilled 2 tokens after 1000ms at 2/sec";
        `,
      },
      {
        id: 'T-04',
        name: 'clamps token count at max capacity',
        fnBody: `
          const limiter = createRateLimiter({ capacity: 3, refillPerSec: 10 });
          limiter("u4", 0, 1);
          const res = limiter("u4", 60000, 1);
          if (res.remaining !== 2) throw new Error("Expected remaining=2, got " + res.remaining);
          return "Capped at capacity=3 after idle period";
        `,
      },
      {
        id: 'T-05',
        name: 'rejects negative cost or empty clientId',
        fnBody: `
          const limiter = createRateLimiter({ capacity: 3, refillPerSec: 1 });
          let threw = false;
          try { limiter("", 0, 1); } catch { threw = true; }
          if (!threw) throw new Error("Expected error on empty clientId");
          const zero = limiter("u5", 0, 0);
          if (!zero.allowed || zero.retryAfterMs < 0) throw new Error("Zero cost failed");
          return "Validated invalid key & zero-cost edge case";
        `,
      },
    ],
  },
  {
    round: 2,
    filename: 'lruCache.js',
    title: 'Challenge #02: TTL-Aware LRU Cache Engine',
    specSummary:
      'Fix recency promotion on get(), capacity eviction order, and expired entry cleanup.',
    starterCode: `/**
 * ERGONS // CHALLENGE #02: TTL-Aware LRU Cache
 * Objective: Evict least-recently-used key when full and expire stale TTL entries.
 */
function createTTLCache(capacity = 3) {
  const store = new Map();

  return {
    get(key, now = Date.now()) {
      if (!store.has(key)) return undefined;
      const entry = store.get(key);
      // [BUG] Expired comparison inverted
      if (entry.expiresAt !== null && now < entry.expiresAt) {
        store.delete(key);
        return undefined;
      }
      // Refresh LRU recency
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },

    set(key, value, ttlMs = 0, now = Date.now()) {
      if (store.has(key)) store.delete(key);
      if (store.size >= capacity) {
        const oldestKey = store.keys().next().value;
        store.delete(oldestKey);
      }
      store.set(key, {
        value,
        expiresAt: ttlMs > 0 ? now + ttlMs : null,
      });
    },

    size() {
      return store.size;
    },
  };
}`,
    tests: [
      {
        id: 'T-01',
        name: 'stores and retrieves non-expired values',
        fnBody: `
          const cache = createTTLCache(2);
          cache.set("a", 42, 5000, 1000);
          if (cache.get("a", 2000) !== 42) throw new Error("Expected 42 before TTL expiry");
          return "Retrieved active key within TTL";
        `,
      },
      {
        id: 'T-02',
        name: 'evicts expired keys upon access',
        fnBody: `
          const cache = createTTLCache(2);
          cache.set("temp", "xyz", 500, 1000);
          if (cache.get("temp", 1600) !== undefined) throw new Error("Expired key must return undefined");
          return "Expired entry evicted cleanly";
        `,
      },
      {
        id: 'T-03',
        name: 'evicts least recently used key when full',
        fnBody: `
          const cache = createTTLCache(2);
          cache.set("a", 1, 0, 0);
          cache.set("b", 2, 0, 0);
          cache.get("a", 10);
          cache.set("c", 3, 0, 20);
          if (cache.get("a", 30) !== 1 || cache.get("b", 30) !== undefined) {
            throw new Error("Expected 'b' to be evicted after 'a' was promoted");
          }
          return "Evicted least recently used key 'b'";
        `,
      },
      {
        id: 'T-04',
        name: 'handles persistent entries with ttlMs = 0',
        fnBody: `
          const cache = createTTLCache(2);
          cache.set("persist", true, 0, 0);
          if (cache.get("persist", 9999999) !== true) throw new Error("Persistent key expired unexpectedly");
          return "ttlMs=0 stayed valid indefinitely";
        `,
      },
      {
        id: 'T-05',
        name: 'updates existing key without growing beyond capacity',
        fnBody: `
          const cache = createTTLCache(2);
          cache.set("k1", 1, 0, 0);
          cache.set("k2", 2, 0, 0);
          cache.set("k1", 10, 0, 5);
          if (cache.size() !== 2 || cache.get("k1", 6) !== 10) {
            throw new Error("Update corrupted cache size or value");
          }
          return "Overwrite preserved capacity=2";
        `,
      },
    ],
  },
  {
    round: 3,
    filename: 'promisePool.js',
    title: 'Challenge #03: Bounded Concurrency Task Scheduler',
    specSummary:
      'Ensure tasks run with max concurrency limit, preserve output order, and never hang on empty arrays.',
    starterCode: `/**
 * ERGONS // CHALLENGE #03: Bounded Concurrency Task Scheduler
 * Objective: Run task functions with at most \`limit\` active at once, preserving order.
 */
async function runWithConcurrency(tasks, limit = 2) {
  if (!Array.isArray(tasks) || tasks.length === 0) return [];
  const results = new Array(tasks.length);
  let nextIndex = 0;

  async function worker() {
    // [BUG] <= causes out-of-bounds undefined task invocation
    while (nextIndex <= tasks.length) {
      const idx = nextIndex++;
      results[idx] = await tasks[idx]();
    }
  }

  const workers = Array.from(
    { length: Math.min(limit, tasks.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}`,
    tests: [
      {
        id: 'T-01',
        name: 'returns empty array for empty task list',
        fnBody: `
          const out = await runWithConcurrency([], 3);
          if (!Array.isArray(out) || out.length !== 0) throw new Error("Expected []");
          return "Handled empty task list";
        `,
      },
      {
        id: 'T-02',
        name: 'preserves input order regardless of completion time',
        fnBody: `
          const out = await runWithConcurrency([
            () => new Promise(r => setTimeout(() => r("first"), 25)),
            () => Promise.resolve("second"),
            () => new Promise(r => setTimeout(() => r("third"), 10)),
          ], 2);
          if (JSON.stringify(out) !== JSON.stringify(["first", "second", "third"])) {
            throw new Error("Order mismatch: " + JSON.stringify(out));
          }
          return "Preserved output order across async delays";
        `,
      },
      {
        id: 'T-03',
        name: 'enforces strict max concurrency limit',
        fnBody: `
          let active = 0, peak = 0;
          const makeTask = (v) => async () => {
            active++;
            peak = Math.max(peak, active);
            await new Promise(r => setTimeout(r, 15));
            active--;
            return v;
          };
          await runWithConcurrency([makeTask(1), makeTask(2), makeTask(3), makeTask(4)], 2);
          if (peak > 2) throw new Error("Peak concurrency exceeded limit: " + peak);
          return "Peak concurrency stayed <= 2";
        `,
      },
      {
        id: 'T-04',
        name: 'handles limit greater than task count',
        fnBody: `
          const out = await runWithConcurrency([() => Promise.resolve(7)], 10);
          if (out[0] !== 7 || out.length !== 1) throw new Error("Unexpected output");
          return "Single task executed cleanly with limit=10";
        `,
      },
      {
        id: 'T-05',
        name: 'propagates task rejection cleanly',
        fnBody: `
          let caught = false;
          try {
            await runWithConcurrency([() => Promise.reject(new Error("BOOM"))], 2);
          } catch (e) {
            caught = e.message === "BOOM";
          }
          if (!caught) throw new Error("Rejection was swallowed");
          return "Propagated async error cleanly";
        `,
      },
    ],
  },
];

export function getChallengeForRound(round = 1) {
  const idx = ((round - 1) % CHALLENGES.length + CHALLENGES.length) % CHALLENGES.length;
  return CHALLENGES[idx];
}
