import { ChallengeTestDef, UnitTestCase } from '../types';

const WORKER_SCRIPT = `
function getFunctionLineOffset() {
  try {
    const fn = new Function('const __x = (() => {\\nthrow new Error("__CALIBRATE__");\\n})();');
    fn();
  } catch (e) {
    if (e && e.stack) {
      const m = e.stack.match(/(?:<anonymous>|Function):(\\d+):(\\d+)/);
      if (m) return Math.max(0, Number(m[1]) - 1);
    }
  }
  return 3;
}

function extractUserLocation(err, lineOffset, userLineCount) {
  if (!err) return null;
  if (typeof err.lineNumber === 'number') {
    const line = Math.max(1, err.lineNumber - lineOffset);
    const col = typeof err.columnNumber === 'number' ? err.columnNumber : 1;
    if (line <= userLineCount) return line + ':' + col;
  }
  if (!err.stack) return null;
  const lines = String(err.stack).split('\\n');
  for (const sLine of lines) {
    const m = sLine.match(/(?:<anonymous>|Function):(\\d+):(\\d+)/);
    if (m) {
      const rawLine = Number(m[1]);
      const col = Number(m[2]);
      const userLine = rawLine - lineOffset;
      if (userLine >= 1 && userLine <= userLineCount) {
        return userLine + ':' + col;
      }
    }
  }
  return null;
}

function locateSyntaxError(code) {
  const codeLines = code.split('\\n');
  const openStack = [];
  let inBlockComment = false;
  let inQuote = null;
  let quoteStart = { line: 1, col: 1 };

  for (let i = 0; i < codeLines.length; i++) {
    const line = codeLines[i];
    const lineNum = i + 1;
    let inLineComment = false;

    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      const next = line[j + 1];

      if (inLineComment) break;
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          j++;
        }
        continue;
      }
      if (inQuote) {
        if (ch === '\\\\') {
          j++;
          continue;
        }
        if (ch === inQuote) {
          inQuote = null;
        }
        continue;
      }

      if (ch === '/' && next === '/') {
        inLineComment = true;
        break;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        j++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '\`') {
        inQuote = ch;
        quoteStart = { line: lineNum, col: j + 1 };
        continue;
      }
      if (ch === '{' || ch === '(' || ch === '[') {
        openStack.push({ ch, line: lineNum, col: j + 1 });
      } else if (ch === '}' || ch === ')' || ch === ']') {
        const expected = ch === '}' ? '{' : ch === ')' ? '(' : '[';
        const top = openStack[openStack.length - 1];
        if (!top || top.ch !== expected) {
          return lineNum + ':' + (j + 1);
        }
        openStack.pop();
      }
    }

    if (inQuote && inQuote !== '\`') {
      return quoteStart.line + ':' + quoteStart.col;
    }

    if (!inBlockComment && !inQuote) {
      const closers = openStack
        .slice()
        .reverse()
        .map((o) => (o.ch === '{' ? '}' : o.ch === '(' ? ')' : ']'))
        .join('');
      const candidate = codeLines.slice(0, lineNum).join('\\n') + '\\n' + closers;
      try {
        new Function(candidate);
      } catch (e) {
        const msg = e && e.message ? e.message : '';
        if (!/Unexpected end of input|unterminated/i.test(msg)) {
          return lineNum + ':1';
        }
      }
    }
  }

  if (inQuote) return quoteStart.line + ':' + quoteStart.col;
  if (openStack.length > 0) {
    const unclosed = openStack[openStack.length - 1];
    return unclosed.line + ':' + unclosed.col;
  }
  return codeLines.length + ':1';
}

self.onmessage = async (event) => {
  const { code, tests } = event.data;
  const lineOffset = getFunctionLineOffset();
  const userLineCount = code.split('\\n').length;

  try {
    new Function(code);
  } catch (syntaxErr) {
    const loc = locateSyntaxError(code);
    const errName = syntaxErr && syntaxErr.name ? syntaxErr.name : 'SyntaxError';
    const errMsg = syntaxErr && syntaxErr.message ? syntaxErr.message : 'Invalid syntax';
    const results = tests.map((tc) => ({
      id: tc.id,
      name: tc.name,
      passed: false,
      durationMs: 1,
      detail: errName + ': ' + errMsg,
      errorLocation: loc,
    }));
    self.postMessage({ results });
    return;
  }

  const wrappedExports =
    'const fetch = undefined, XMLHttpRequest = undefined, WebSocket = undefined, EventSource = undefined, importScripts = undefined; ' +
    'const __challengeExports = (() => {\\n' +
    code +
    '\\nreturn {\\n' +
    '  createRateLimiter: typeof createRateLimiter === "function" ? createRateLimiter : undefined,\\n' +
    '  createTTLCache: typeof createTTLCache === "function" ? createTTLCache : undefined,\\n' +
    '  runWithConcurrency: typeof runWithConcurrency === "function" ? runWithConcurrency : undefined\\n' +
    '};\\n})();\\n';

  const results = [];
  for (const tc of tests) {
    const start = performance.now();
    try {
      const runner = new Function(
        wrappedExports +
          ';return (async () => {\\nconst { createRateLimiter, createTTLCache, runWithConcurrency } = __challengeExports;\\n' +
          tc.fnBody +
          '\\n})();'
      );
      const detail = await runner();
      results.push({
        id: tc.id,
        name: tc.name,
        passed: true,
        durationMs: Math.max(1, Math.round(performance.now() - start)),
        detail: String(detail || 'Passed'),
        errorLocation: null,
      });
    } catch (err) {
      const loc = extractUserLocation(err, lineOffset, userLineCount);
      const errName = err && err.name && err.name !== 'Error' ? err.name + ': ' : '';
      const errMsg = err && err.message ? err.message : String(err);
      results.push({
        id: tc.id,
        name: tc.name,
        passed: false,
        durationMs: Math.max(1, Math.round(performance.now() - start)),
        detail: errName + errMsg,
        errorLocation: loc,
      });
    }
  }
  self.postMessage({ results });
};
`;

export function runTestsInWebWorker(
  code: string,
  tests: ChallengeTestDef[],
  timeoutMs = 3000
): Promise<UnitTestCase[]> {
  return new Promise((resolve) => {
    const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(
        tests.map((tc) => ({
          id: tc.id,
          name: tc.name,
          passed: false,
          durationMs: timeoutMs,
          detail: 'Time Limit Exceeded (3000ms infinite-loop guard triggered)',
          errorLocation: 'timeout',
        }))
      );
    }, timeoutMs);

    worker.onmessage = (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(e.data.results as UnitTestCase[]);
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      resolve(
        tests.map((tc) => ({
          id: tc.id,
          name: tc.name,
          passed: false,
          durationMs: 1,
          detail: err.message || 'Syntax / Runtime Error',
          errorLocation: err.lineno ? `${err.lineno}:${err.colno || 1}` : null,
        }))
      );
    };

    const normalizedCode = code.replace(/^(\s*)export\s+/gm, '$1');
    worker.postMessage({ code: normalizedCode, tests });
  });
}
