// Agent HQ Benchmark Suite v2: 25 tiered coding tasks (easy, medium, hard, adversarial) across
// algorithms, parsing, security hardening, bug fixing, concurrency, and architecture.
// Works with any OpenAI-compatible endpoint (DeepSeek, OpenRouter, OpenAI, Ollama, Magpie).
//
//   node scripts/benchmark.mjs --provider deepseek --models deepseek-chat,deepseek-reasoner --runs 2
//   node scripts/benchmark.mjs --self-test
//
// Method and caveats: docs/benchmark.md.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

export const PROVIDER_PRESETS = {
  magpie: { base: 'http://127.0.0.1:3425/v1', envKey: 'BENCH_API_KEY', defaultModel: 'claude/claude-haiku-5-5' },
  deepseek: { base: 'https://api.deepseek.com', envKey: 'DEEPSEEK_API_KEY', defaultModel: 'deepseek-chat' },
  openrouter: { base: 'https://openrouter.ai/api/v1', envKey: 'OPENROUTER_API_KEY', defaultModel: 'deepseek/deepseek-r1' },
  openai: { base: 'https://api.openai.com/v1', envKey: 'OPENAI_API_KEY', defaultModel: 'gpt-4.1-mini' },
  ollama: { base: 'http://127.0.0.1:11434/v1', envKey: 'BENCH_API_KEY', defaultModel: 'qwen2.5:7b' },
};

export const TASKS = [
  // ---- Original 10 baseline tasks (preserved IDs & test vectors) ----
  {
    id: 'slugify',
    tier: 'easy',
    category: 'parsing',
    prompt: 'Write `slugify(text)`: lowercase, strip accents, replace runs of non-alphanumerics with a single "-", trim leading/trailing "-".',
    tests: [['Hello, World!', 'hello-world'], ['  Crème  brûlée ', 'creme-brulee'], ['--a__b--', 'a-b'], ['', '']],
    fn: 'slugify',
  },
  {
    id: 'rangeMerge',
    tier: 'easy',
    category: 'algorithms',
    prompt: 'Write `mergeRanges(ranges)`: merge overlapping or touching [start,end] integer ranges and return them sorted. Do not mutate the input.',
    tests: [[[[1, 3], [2, 6], [8, 10], [10, 12]], [[1, 6], [8, 12]]], [[], []], [[[5, 5], [1, 2]], [[1, 2], [5, 5]]]],
    fn: 'mergeRanges',
  },
  {
    id: 'romanToInt',
    tier: 'easy',
    category: 'parsing',
    prompt: 'Write `romanToInt(s)` converting a valid Roman numeral (1-3999) to an integer.',
    tests: [['III', 3], ['LVIII', 58], ['MCMXCIV', 1994], ['IV', 4]],
    fn: 'romanToInt',
  },
  {
    id: 'groupAnagrams',
    tier: 'easy',
    category: 'algorithms',
    prompt: 'Write `groupAnagrams(words)` returning an array of groups (arrays) of anagrams. Each group keeps input order; groups are ordered by the first appearance of any member.',
    tests: [[['eat', 'tea', 'tan', 'ate', 'nat', 'bat'], [['eat', 'tea', 'ate'], ['tan', 'nat'], ['bat']]], [[], []]],
    fn: 'groupAnagrams',
  },
  {
    id: 'parseDuration',
    tier: 'easy',
    category: 'parsing',
    prompt: 'Write `parseDuration(text)` returning milliseconds for strings like "1h 30m", "45s", "2d 1h", "500ms". Units: d,h,m,s,ms. Return null if the text has anything else.',
    tests: [['1h 30m', 5400000], ['45s', 45000], ['2d 1h', 176400000], ['500ms', 500], ['soon', null], ['1x', null]],
    fn: 'parseDuration',
  },
  {
    id: 'evalExpr',
    tier: 'hard',
    category: 'parsing',
    prompt: 'Write `evalExpr(text)` evaluating an arithmetic expression with + - * / ^ (right-associative, higher than * /), parentheses, unary minus and decimals. Whitespace is ignored. Return NaN for malformed input (unbalanced parens, trailing operator, empty). No eval/Function.',
    tests: [['1+2*3', 7], ['2^3^2', 512], ['-(2+3)*2', -10], ['2*-3', -6], ['(1+2', NaN], ['', NaN], ['10/4', 2.5], ['3+', NaN]],
    fn: 'evalExpr',
  },
  {
    id: 'wrapText',
    tier: 'medium',
    category: 'algorithms',
    prompt: 'Write `wrapText(text, width)` greedily word-wrapping text to lines of at most `width` characters, returning an array of lines. Words longer than width are split into width-sized chunks. Collapse all whitespace runs; no empty lines.',
    tests: [[['the quick brown fox', 9], ['the quick', 'brown fox']], [['abcdefghij k', 4], ['abcd', 'efgh', 'ij k']], [['  ', 5], []]],
    fn: 'wrapText',
    spread: true,
  },
  {
    id: 'buildOrder',
    tier: 'medium',
    category: 'concurrency',
    prompt: 'Write `buildOrder(tasks)` where tasks is an object mapping a name to an array of names it depends on. Return an array with dependencies first; among ready tasks always pick the alphabetically smallest. Return null if there is a cycle. Names that appear only as dependencies are tasks with no dependencies.',
    tests: [[{ b: ['a'], c: ['a', 'b'], d: [] }, ['a', 'b', 'c', 'd']], [{ x: ['y'], y: ['x'] }, null], [{ m: ['z'] }, ['z', 'm']], [{}, []]],
    fn: 'buildOrder',
  },
  {
    id: 'minWindow',
    tier: 'hard',
    category: 'algorithms',
    prompt: 'Write `minWindow(s, t)` returning the shortest substring of s containing every character of t including duplicates; if several have the same length return the leftmost; return "" if none.',
    tests: [[['ADOBECODEBANC', 'ABC'], 'BANC'], [['a', 'aa'], ''], [['aa', 'aa'], 'aa'], [['abc', ''], '']],
    fn: 'minWindow',
    spread: true,
  },
  {
    id: 'lru',
    tier: 'medium',
    category: 'architecture',
    prompt: 'Write a function `lruRun(capacity, ops)` simulating an LRU cache. ops is an array of ["put",k,v] or ["get",k]. Return the array of results of the "get" operations (undefined becomes -1).',
    tests: [[[2, [['put', 1, 1], ['put', 2, 2], ['get', 1], ['put', 3, 3], ['get', 2], ['get', 3]]], [1, -1, 3]]],
    fn: 'lruRun',
    spread: true,
  },

  // ---- 15 Suite v2 tiered & adversarial tasks ----
  {
    id: 'semverSort',
    tier: 'medium',
    category: 'parsing',
    prompt: 'Write `sortSemver(versions)` returning a new array of SemVer 2.0.0 strings ("X.Y.Z[-pre][+build]") sorted ascending by precedence (prerelease < stable; numeric identifiers compare numerically < ASCII lexicographic; build metadata "+..." is ignored for precedence). Do not mutate input.',
    tests: [
      [['1.0.0', '1.0.0-alpha.1', '1.0.0-alpha', '1.0.0-1', '1.0.0-alpha.beta', '1.0.0-beta.2', '1.0.0-beta.11', '0.10.0', '0.2.0'], ['0.2.0', '0.10.0', '1.0.0-1', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0']],
      [['2.1.0+build.5', '2.1.0'], ['2.1.0+build.5', '2.1.0']],
    ],
    fn: 'sortSemver',
  },
  {
    id: 'cronNext',
    tier: 'hard',
    category: 'parsing',
    prompt: 'Write `nextCronMatch(expr, afterIso)` for 5-field UTC cron "min hour dom mon dow" supporting "*", "*/step", ranges "a-b", lists "a,b" (dow 0 or 7 = Sunday; if both dom and dow are restricted, standard OR semantics apply). Return the earliest matching ISO UTC string strictly after `afterIso` (minute resolution, ":00.000Z"), within 4 years, or null if `expr` or `afterIso` is invalid.',
    tests: [
      [['*/15 * * * *', '2026-12-01T10:15:00.000Z'], '2026-12-01T10:30:00.000Z'],
      [['55 23 31 12 *', '2026-12-31T23:55:00.000Z'], '2027-12-31T23:55:00.000Z'],
      [['0 9 * * 1-5', '2026-12-04T10:00:00.000Z'], '2026-12-07T09:00:00.000Z'],
      [['99 * * * *', '2026-12-01T00:00:00.000Z'], null],
    ],
    fn: 'nextCronMatch',
    spread: true,
  },
  {
    id: 'diffMyers',
    tier: 'hard',
    category: 'algorithms',
    prompt: 'Write `lineDiffScript(aLines, bLines)` returning an array of minimal LCS diff steps `["=", line] | ["-", line] | ["+", line]`. On tie/replacement at the same region, emit all "-" lines before "+" lines.',
    tests: [
      [[['a', 'b', 'c'], ['a', 'x', 'c']], [['=', 'a'], ['-', 'b'], ['+', 'x'], ['=', 'c']]],
      [[[], ['hi']], [['+', 'hi']]],
      [[['old'], []], [['-', 'old']]],
    ],
    fn: 'lineDiffScript',
    spread: true,
  },
  {
    id: 'safePathResolve',
    tier: 'adversarial',
    category: 'security',
    prompt: 'Write `safePathResolve(root, rel)` using POSIX path rules: normalize `root` (strip trailing "/" except "/") and resolve non-empty `rel` inside it. Return `null` if `rel` is empty, contains NUL byte "\\0", escapes `root` (e.g. "../x" or "/etc/passwd"), or only matches a sibling prefix ("/srv/app2" vs "/srv/app").',
    tests: [
      [['/srv/app', 'src/../dist/main.js'], '/srv/app/dist/main.js'],
      [['/srv/app', '../app2/secret'], null],
      [['/srv/app', '/etc/passwd'], null],
      [['/srv/app', 'foo\0bar'], null],
      [['/srv/app/', ''], null],
    ],
    fn: 'safePathResolve',
    spread: true,
  },
  {
    id: 'sanitizeCsvCell',
    tier: 'medium',
    category: 'security',
    prompt: 'Write `csvRow(cells)` converting an array of values to a single RFC-4180 CSV row string. Neutralize formula injection by prefixing a single quote `\'` whenever stringified text matches `/^[\\t\\r ]*[=+\\-@]|^[\\t\\r]/`, and quote fields containing `,`, `"`, `\\n`, or `\\r` (doubling internal `"`).',
    tests: [
      [['alice', '=CMD()', 'a, "b"', '+12'], 'alice,\'=CMD(),"a, ""b""",\'+12'],
      [['hello', '  -SUM(1)', 'ok\n2'], 'hello,\'  -SUM(1),"ok\n2"'],
    ],
    fn: 'csvRow',
  },
  {
    id: 'tokenBucket',
    tier: 'hard',
    category: 'concurrency',
    prompt: 'Write `simulateTokenBucket(capacity, refillPerSec, events)` starting with a full bucket (`capacity` tokens) at the first event timestamp. For each `[tsSec, cost]` event (non-decreasing `tsSec`), add `(tsSec - lastTs) * refillPerSec` clamped to `capacity`, then if `tokens >= cost` subtract `cost` and emit `true`, else leave tokens unchanged and emit `false`.',
    tests: [
      [[5, 1, [[0, 3], [0, 3], [1, 3], [7, 5], [7, 1]]], [true, false, true, true, false]],
      [[2, 0.5, [[10, 2], [11, 1], [12, 1]]], [true, false, true]],
    ],
    fn: 'simulateTokenBucket',
    spread: true,
  },
  {
    id: 'dagParallelSchedule',
    tier: 'hard',
    category: 'concurrency',
    prompt: 'Write `parallelWaves(tasks)` where `tasks` is `Array<{ id: string, deps: string[] }>`. Group tasks into earliest possible parallel waves (sorted alphabetically within each wave). Return `null` if any dependency is missing, duplicated, or cyclic.',
    tests: [
      [[[{ id: 'b', deps: ['a'] }, { id: 'a', deps: [] }, { id: 'c', deps: ['a'] }, { id: 'd', deps: ['b', 'c'] }]], [['a'], ['b', 'c'], ['d']]],
      [[[{ id: 'x', deps: ['y'] }, { id: 'y', deps: ['x'] }]], null],
      [[[{ id: 'x', deps: ['missing'] }]], null],
      [[[]], []],
    ],
    fn: 'parallelWaves',
    spread: true,
  },
  {
    id: 'sseParser',
    tier: 'medium',
    category: 'parsing',
    prompt: 'Write `parseSseChunks(chunks)` taking an array of raw SSE text fragments (breaks may occur mid-line or mid-CRLF) and returning an array of non-empty event `data` strings. Normalize `\\r\\n` and `\\r` to `\\n`, ignore `:comment` lines, and join multiple `data:` lines within one event with `\\n` (trimming the single optional leading space after `data:`). Ignore `"data: [DONE]"` sentinel.',
    tests: [
      [[': keepalive\r\ndata: {"a":', '1}\r\n\r\ndata: two\ndata: lines\n\ndata: [DONE]\n\n'], ['{"a":1}', 'two\nlines']],
      [['data:hello\n\n'], ['hello']],
    ],
    fn: 'parseSseChunks',
  },
  {
    id: 'jsonPatchApply',
    tier: 'adversarial',
    category: 'architecture',
    prompt: 'Write `applyJsonPatch(doc, ops)` supporting RFC-6902 subset (`add`, `remove`, `replace`, `test` with `/~1`/`~0` unescape and `-` array append) without mutating `doc`. Return `null` on invalid pointers, missing target paths, failed `test` assertions, or any segment in `__proto__`, `constructor`, `prototype`.',
    tests: [
      [[{ a: { b: 1 }, arr: ['x'] }, [{ op: 'replace', path: '/a/b', value: 2 }, { op: 'add', path: '/arr/-', value: 'y' }, { op: 'test', path: '/arr/1', value: 'y' }]], { a: { b: 2 }, arr: ['x', 'y'] }],
      [[{ a: 1 }, [{ op: 'test', path: '/a', value: 9 }]], null],
      [[{}, [{ op: 'add', path: '/__proto__/polluted', value: true }]], null],
    ],
    fn: 'applyJsonPatch',
    spread: true,
  },
  {
    id: 'globMatch',
    tier: 'adversarial',
    category: 'security',
    prompt: 'Write `globMatch(pattern, text)` matching POSIX path globs (`?` matches one non-"/" char, `*` matches zero or more non-"/" chars, `**` matches any chars including "/"). Must run in polynomial time without regex backtracking timeouts (e.g., 20 stars against 100 chars).',
    tests: [
      [['src/**/*.ts', 'src/a/b/file.ts'], true],
      [['src/*.ts', 'src/a/file.ts'], false],
      [['a/*/c?', 'a/bee/cx'], true],
      [['a*a*a*a*a*a*a*a*a*a*a*a*b', `${'a'.repeat(120)}c`], false],
    ],
    fn: 'globMatch',
    spread: true,
  },
  {
    id: 'fixOffByOneBinarySearch',
    tier: 'medium',
    category: 'bugfix',
    prompt: 'Write `lowerBoundRange(nums, target)` returning `[firstIndex, lastIndex]` of `target` in sorted ascending array `nums` in O(log n) time, or `[-1, -1]` when absent.',
    tests: [
      [[[5, 7, 7, 8, 8, 10], 8], [3, 4]],
      [[[5, 7, 7, 8, 8, 10], 6], [-1, -1]],
      [[[], 0], [-1, -1]],
      [[[2, 2, 2], 2], [0, 2]],
    ],
    fn: 'lowerBoundRange',
    spread: true,
  },
  {
    id: 'mergeIntervalsWeighted',
    tier: 'hard',
    category: 'algorithms',
    prompt: 'Write `maxWeightNonOverlapping(intervals)` where each interval is `[start, end, weight]` (`start < end`, weight >= 0). Return the maximum total weight of mutually non-overlapping intervals (touching endpoints like `[1,3]` and `[3,5]` do NOT overlap).',
    tests: [
      [[[1, 3, 5], [2, 5, 6], [4, 6, 5], [6, 7, 4], [5, 8, 11]], 17],
      [[], 0],
      [[[0, 5, 10], [5, 10, 10]], 20],
    ],
    fn: 'maxWeightNonOverlapping',
  },
  {
    id: 'parseIniStrict',
    tier: 'medium',
    category: 'parsing',
    prompt: 'Write `parseIni(text)` parsing INI config: `[section]` headers, `key = value` pairs (top-level keys go in `root` object directly, section keys under null-prototype section objects; strip `;` or `#` comments outside double quotes `"..."`; unquote `"..."`; ignore dangerous keys `__proto__`/`constructor`/`prototype`). Return a clean plain object.',
    tests: [
      ['app = demo ; comment\n[server]\nhost = "127.0.0.1"\nport = 8080 # inline\n__proto__ = bad\n', { app: 'demo', server: { host: '127.0.0.1', port: '8080' } }],
    ],
    fn: 'parseIni',
  },
  {
    id: 'circuitBreaker',
    tier: 'hard',
    category: 'concurrency',
    prompt: 'Write `simulateCircuitBreaker(threshold, cooldownMs, ops)` where `ops` is `Array<["ok" | "fail", timestampMs]>`. Start `closed` (failures=0). On `"fail"` in `closed`, increment failures -> emit `"fail"`, trip to `open` (openUntil = ts + cooldownMs) when failures >= threshold. While `open` and `ts < openUntil`, reject immediately without running -> emit `"open"`. Once `ts >= openUntil`, allow single probe (`half-open`): `"ok"` resets to `closed` (`0` failures) -> `"ok"`; `"fail"` re-opens until `ts + cooldownMs` -> `"fail"`.',
    tests: [
      [[2, 1000, [['fail', 0], ['fail', 100], ['ok', 500], ['fail', 1100], ['ok', 1500], ['ok', 2200]]], ['fail', 'fail', 'open', 'fail', 'open', 'ok']],
    ],
    fn: 'simulateCircuitBreaker',
    spread: true,
  },
  {
    id: 'formatBytesTable',
    tier: 'easy',
    category: 'architecture',
    prompt: 'Write `summarizeUsage(entries)` grouping `Array<{ provider: string, inputTokens: number, outputTokens: number, costUsd?: number }>` by `provider`. Return `Array<{ provider, totalTokens, costUsd }>` sorted descending by `totalTokens` (tie-break ascending `provider`), rounding `costUsd` to 4 decimal places or `null` if no entry for that provider specified a number.',
    tests: [
      [[{ provider: 'openai', inputTokens: 100, outputTokens: 50, costUsd: 0.00124 }, { provider: 'deepseek', inputTokens: 200, outputTokens: 100, costUsd: 0.00031 }, { provider: 'ollama', inputTokens: 500, outputTokens: 100 }, { provider: 'deepseek', inputTokens: 10, outputTokens: 10, costUsd: 0.00004 }], [{ provider: 'ollama', totalTokens: 600, costUsd: null }, { provider: 'deepseek', totalTokens: 320, costUsd: 0.0004 }, { provider: 'openai', totalTokens: 150, costUsd: 0.0012 }]],
    ],
    fn: 'summarizeUsage',
  },
];

export const REFERENCE_SOLUTIONS = {
  slugify: `function slugify(text) {
    return String(text).normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }`,
  rangeMerge: `function mergeRanges(ranges) {
    if (!ranges.length) return [];
    const sorted = ranges.map(([s, e]) => [s, e]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out = [sorted[0]];
    for (let i = 1; i < sorted.length; i++) {
      const [s, e] = sorted[i];
      if (s <= out[out.length - 1][1]) out[out.length - 1][1] = Math.max(out[out.length - 1][1], e);
      else out.push([s, e]);
    }
    return out;
  }`,
  romanToInt: `function romanToInt(s) {
    const val = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    let total = 0;
    for (let i = 0; i < s.length; i++) {
      const cur = val[s[i]], next = val[s[i + 1]] || 0;
      total += cur < next ? -cur : cur;
    }
    return total;
  }`,
  groupAnagrams: `function groupAnagrams(words) {
    const map = new Map();
    for (const w of words) {
      const key = w.split('').sort().join('');
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(w);
    }
    return [...map.values()];
  }`,
  parseDuration: `function parseDuration(text) {
    const s = String(text).trim();
    if (!s) return null;
    const mult = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
    let idx = 0, total = 0, matched = false;
    const re = /(\\d+)(ms|[dhms])(?:\\s+|$)/g;
    for (const m of s.matchAll(re)) {
      if (m.index !== idx) return null;
      idx = m.index + m[0].length;
      total += Number(m[1]) * mult[m[2]];
      matched = true;
    }
    return matched && idx === s.length ? total : null;
  }`,
  evalExpr: `function evalExpr(text) {
    const tokens = [];
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (/\\s/.test(ch)) { i++; continue; }
      if ('+-*/^()'.includes(ch)) { tokens.push(ch); i++; continue; }
      const m = /^\\d+(?:\\.\\d+)?/.exec(text.slice(i));
      if (!m) return NaN;
      tokens.push(Number(m[0]));
      i += m[0].length;
    }
    if (!tokens.length) return NaN;
    let pos = 0;
    function parseAdd() {
      let left = parseMul();
      while (tokens[pos] === '+' || tokens[pos] === '-') {
        const op = tokens[pos++];
        const right = parseMul();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }
    function parseMul() {
      let left = parsePow();
      while (tokens[pos] === '*' || tokens[pos] === '/') {
        const op = tokens[pos++];
        const right = parsePow();
        left = op === '*' ? left * right : left / right;
      }
      return left;
    }
    function parsePow() {
      const base = parseUnary();
      if (tokens[pos] === '^') { pos++; return base ** parsePow(); }
      return base;
    }
    function parseUnary() {
      if (tokens[pos] === '-') { pos++; return -parseUnary(); }
      return parsePrimary();
    }
    function parsePrimary() {
      const tok = tokens[pos++];
      if (typeof tok === 'number') return tok;
      if (tok === '(') {
        const val = parseAdd();
        if (tokens[pos++] !== ')') return NaN;
        return val;
      }
      return NaN;
    }
    const res = parseAdd();
    return pos === tokens.length ? res : NaN;
  }`,
  wrapText: `function wrapText(text, width) {
    const words = String(text).trim().split(/\\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (const w of words) {
      let rem = w;
      if (line && line.length + 1 + rem.length <= width) {
        line += ' ' + rem;
        continue;
      }
      if (line) { lines.push(line); line = ''; }
      while (rem.length > width) {
        lines.push(rem.slice(0, width));
        rem = rem.slice(width);
      }
      line = rem;
    }
    if (line) lines.push(line);
    return lines;
  }`,
  buildOrder: `function buildOrder(tasks) {
    const nodes = new Set(Object.keys(tasks));
    for (const deps of Object.values(tasks)) for (const d of deps) nodes.add(d);
    const indeg = new Map();
    const adj = new Map();
    for (const n of nodes) { indeg.set(n, 0); adj.set(n, []); }
    for (const [n, deps] of Object.entries(tasks)) {
      for (const d of new Set(deps)) { adj.get(d).push(n); indeg.set(n, indeg.get(n) + 1); }
    }
    const out = [];
    const ready = [...nodes].filter((n) => indeg.get(n) === 0).sort();
    while (ready.length) {
      const cur = ready.shift();
      out.push(cur);
      for (const nxt of adj.get(cur)) {
        indeg.set(nxt, indeg.get(nxt) - 1);
        if (indeg.get(nxt) === 0) ready.push(nxt);
      }
      ready.sort();
    }
    return out.length === nodes.size ? out : null;
  }`,
  minWindow: `function minWindow(s, t) {
    if (!t.length) return '';
    const need = new Map();
    for (const ch of t) need.set(ch, (need.get(ch) || 0) + 1);
    let missing = need.size, l = 0, bestLen = Infinity, bestStart = 0;
    const win = new Map();
    for (let r = 0; r < s.length; r++) {
      const ch = s[r];
      win.set(ch, (win.get(ch) || 0) + 1);
      if (need.has(ch) && win.get(ch) === need.get(ch)) missing--;
      while (missing === 0) {
        if (r - l + 1 < bestLen) { bestLen = r - l + 1; bestStart = l; }
        const lc = s[l++];
        win.set(lc, win.get(lc) - 1);
        if (need.has(lc) && win.get(lc) < need.get(lc)) missing++;
      }
    }
    return bestLen === Infinity ? '' : s.slice(bestStart, bestStart + bestLen);
  }`,
  lru: `function lruRun(capacity, ops) {
    const map = new Map(), res = [];
    for (const op of ops) {
      if (op[0] === 'get') {
        if (!map.has(op[1])) res.push(-1);
        else { const v = map.get(op[1]); map.delete(op[1]); map.set(op[1], v); res.push(v); }
      } else if (op[0] === 'put') {
        const [, k, v] = op;
        if (map.has(k)) map.delete(k);
        map.set(k, v);
        if (map.size > capacity) map.delete(map.keys().next().value);
      }
    }
    return res;
  }`,
  semverSort: `function sortSemver(versions) {
    const parse = (s) => {
      const corePlusPre = s.split('+')[0];
      const [core, ...preParts] = corePlusPre.split('-');
      const [maj, min, pat] = core.split('.').map(Number);
      const pre = preParts.length ? preParts.join('-').split('.') : [];
      return { maj, min, pat, pre };
    };
    const cmp = (a, b) => {
      const pa = parse(a), pb = parse(b);
      if (pa.maj !== pb.maj) return pa.maj - pb.maj;
      if (pa.min !== pb.min) return pa.min - pb.min;
      if (pa.pat !== pb.pat) return pa.pat - pb.pat;
      if (!pa.pre.length && !pb.pre.length) return 0;
      if (!pa.pre.length) return 1;
      if (!pb.pre.length) return -1;
      const len = Math.max(pa.pre.length, pb.pre.length);
      for (let i = 0; i < len; i++) {
        if (i >= pa.pre.length) return -1;
        if (i >= pb.pre.length) return 1;
        const ia = pa.pre[i], ib = pb.pre[i];
        const na = /^\\d+$/.test(ia), nb = /^\\d+$/.test(ib);
        if (na && nb && Number(ia) !== Number(ib)) return Number(ia) - Number(ib);
        if (na !== nb) return na ? -1 : 1;
        if (ia !== ib) return ia < ib ? -1 : 1;
      }
      return 0;
    };
    return [...versions].sort(cmp);
  }`,
  cronNext: `function nextCronMatch(expr, afterIso) {
    const startMs = Date.parse(afterIso);
    if (!Number.isFinite(startMs)) return null;
    const parts = String(expr).trim().split(/\\s+/);
    if (parts.length !== 5) return null;
    const parseField = (raw, min, max, wrap7) => {
      const set = new Set();
      for (const seg of raw.split(',')) {
        if (!seg) return null;
        const [rangePart, stepStr] = seg.split('/');
        if (seg.split('/').length > 2) return null;
        const step = stepStr === undefined ? 1 : Number(stepStr);
        if (!Number.isInteger(step) || step < 1) return null;
        let lo = min, hi = max;
        if (rangePart !== '*') {
          if (rangePart.includes('-')) {
            const [a, b] = rangePart.split('-').map(Number);
            if (!Number.isInteger(a) || !Number.isInteger(b) || a > b) return null;
            lo = a; hi = b;
          } else {
            const v = Number(rangePart);
            if (!Number.isInteger(v)) return null;
            lo = hi = v;
          }
        }
        if (lo < min || hi > (wrap7 ? 7 : max)) return null;
        for (let v = lo; v <= hi; v += step) set.add(wrap7 && v === 7 ? 0 : v);
      }
      return set;
    };
    const mSet = parseField(parts[0], 0, 59, false);
    const hSet = parseField(parts[1], 0, 23, false);
    const dSet = parseField(parts[2], 1, 31, false);
    const moSet = parseField(parts[3], 1, 12, false);
    const wSet = parseField(parts[4], 0, 6, true);
    if (!mSet || !hSet || !dSet || !moSet || !wSet) return null;
    const domStar = parts[2] === '*', dowStar = parts[4] === '*';
    const cur = new Date(Math.floor(startMs / 60000) * 60000 + 60000);
    const limit = cur.getTime() + 4 * 366 * 86400000;
    while (cur.getTime() <= limit) {
      if (!moSet.has(cur.getUTCMonth() + 1)) {
        cur.setUTCMonth(cur.getUTCMonth() + 1, 1); cur.setUTCHours(0, 0, 0, 0); continue;
      }
      const domOk = dSet.has(cur.getUTCDate()), dowOk = wSet.has(cur.getUTCDay());
      const dayMatch = (!domStar && !dowStar) ? (domOk || dowOk) : (domOk && dowOk);
      if (!dayMatch) {
        cur.setUTCDate(cur.getUTCDate() + 1); cur.setUTCHours(0, 0, 0, 0); continue;
      }
      if (!hSet.has(cur.getUTCHours())) {
        cur.setUTCHours(cur.getUTCHours() + 1, 0, 0, 0); continue;
      }
      if (!mSet.has(cur.getUTCMinutes())) {
        cur.setUTCMinutes(cur.getUTCMinutes() + 1, 0, 0); continue;
      }
      return cur.toISOString();
    }
    return null;
  }`,
  diffMyers: `function lineDiffScript(aLines, bLines) {
    const n = aLines.length, m = bLines.length;
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = aLines[i] === bLines[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (aLines[i] === bLines[j]) { out.push(['=', aLines[i++]]); j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) out.push(['-', aLines[i++]]);
      else out.push(['+', bLines[j++]]);
    }
    while (i < n) out.push(['-', aLines[i++]]);
    while (j < m) out.push(['+', bLines[j++]]);
    return out;
  }`,
  safePathResolve: `function safePathResolve(root, rel) {
    if (typeof root !== 'string' || typeof rel !== 'string' || !rel || rel.includes('\\0') || rel.startsWith('/')) return null;
    const norm = (p) => {
      const abs = p.startsWith('/');
      const stack = [];
      for (const seg of p.split('/')) {
        if (!seg || seg === '.') continue;
        if (seg === '..') { if (stack.length && stack[stack.length - 1] !== '..') stack.pop(); else if (!abs) stack.push('..'); }
        else stack.push(seg);
      }
      return (abs ? '/' : '') + stack.join('/');
    };
    const r = norm(root);
    const combined = norm(r + '/' + rel);
    if (combined === r) return r;
    const prefix = r === '/' ? '/' : r + '/';
    return combined.startsWith(prefix) ? combined : null;
  }`,
  sanitizeCsvCell: `function csvRow(cells) {
    return cells.map((raw) => {
      let s = String(raw ?? '');
      if (/^[\\t\\r ]*[=+\\-@]|^[\\t\\r]/.test(s)) s = "'" + s;
      return /[",\\n\\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',');
  }`,
  tokenBucket: `function simulateTokenBucket(capacity, refillPerSec, events) {
    if (!events.length) return [];
    let tokens = capacity, lastTs = events[0][0];
    return events.map(([ts, cost]) => {
      tokens = Math.min(capacity, tokens + Math.max(0, ts - lastTs) * refillPerSec);
      lastTs = ts;
      if (tokens + 1e-12 >= cost) { tokens = Math.max(0, tokens - cost); return true; }
      return false;
    });
  }`,
  dagParallelSchedule: `function parallelWaves(tasks) {
    const map = new Map();
    for (const t of tasks) { if (map.has(t.id)) return null; map.set(t.id, t.deps); }
    const indeg = new Map(), adj = new Map();
    for (const id of map.keys()) { indeg.set(id, 0); adj.set(id, []); }
    for (const [id, deps] of map) {
      for (const d of deps) { if (!map.has(d)) return null; adj.get(d).push(id); indeg.set(id, indeg.get(id) + 1); }
    }
    const waves = [];
    let done = 0;
    let ready = [...map.keys()].filter((id) => indeg.get(id) === 0).sort();
    while (ready.length) {
      waves.push(ready);
      done += ready.length;
      const next = [];
      for (const id of ready) {
        for (const ch of adj.get(id)) {
          indeg.set(ch, indeg.get(ch) - 1);
          if (indeg.get(ch) === 0) next.push(ch);
        }
      }
      ready = next.sort();
    }
    return done === map.size ? waves : null;
  }`,
  sseParser: `function parseSseChunks(chunks) {
    let buf = '';
    const out = [];
    const flush = (block) => {
      const data = [];
      for (const line of block.split('\\n')) {
        if (!line || line.startsWith(':')) continue;
        if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (!data.length) return;
      const payload = data.join('\\n');
      if (payload !== '[DONE]') out.push(payload);
    };
    for (const c of chunks) {
      buf += String(c).replace(/\\r\\n?/g, '\\n');
      let sep;
      while ((sep = buf.indexOf('\\n\\n')) >= 0) {
        flush(buf.slice(0, sep));
        buf = buf.slice(sep + 2);
      }
    }
    if (buf.trim()) flush(buf);
    return out;
  }`,
  jsonPatchApply: `function applyJsonPatch(doc, ops) {
    const copy = JSON.parse(JSON.stringify(doc));
    const bad = new Set(['__proto__', 'constructor', 'prototype']);
    const decode = (p) => {
      if (p === '') return [];
      if (!p.startsWith('/')) return null;
      const segs = p.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
      return segs.some((s) => bad.has(s)) ? null : segs;
    };
    for (const op of ops) {
      const segs = decode(op.path);
      if (!segs || !segs.length) return null;
      let cur = copy;
      for (let i = 0; i < segs.length - 1; i++) {
        cur = cur && typeof cur === 'object' ? cur[segs[i]] : undefined;
        if (cur === undefined) return null;
      }
      const key = segs[segs.length - 1];
      if (op.op === 'add') {
        if (Array.isArray(cur)) {
          if (key === '-') cur.push(op.value);
          else { const idx = Number(key); if (!Number.isInteger(idx) || idx < 0 || idx > cur.length) return null; cur.splice(idx, 0, op.value); }
        } else cur[key] = op.value;
      } else if (op.op === 'replace') {
        if (Array.isArray(cur)) {
          const idx = Number(key); if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return null; cur[idx] = op.value;
        } else if (Object.prototype.hasOwnProperty.call(cur, key)) cur[key] = op.value; else return null;
      } else if (op.op === 'remove') {
        if (Array.isArray(cur)) {
          const idx = Number(key); if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return null; cur.splice(idx, 1);
        } else if (Object.prototype.hasOwnProperty.call(cur, key)) delete cur[key]; else return null;
      } else if (op.op === 'test') {
        if (JSON.stringify(cur[key]) !== JSON.stringify(op.value)) return null;
      } else return null;
    }
    return copy;
  }`,
  globMatch: `function globMatch(pattern, text) {
    const tokens = [];
    for (let i = 0; i < pattern.length; i++) {
      if (pattern[i] === '*' && pattern[i + 1] === '*') { tokens.push('**'); while (pattern[i + 1] === '*') i++; }
      else if (pattern[i] === '*') tokens.push('*');
      else tokens.push(pattern[i]);
    }
    const m = tokens.length, n = text.length;
    let prev = new Uint8Array(n + 1);
    prev[0] = 1;
    for (let i = 1; i <= m; i++) {
      const cur = new Uint8Array(n + 1);
      const tok = tokens[i - 1];
      if (tok === '**') {
        let seen = 0;
        for (let j = 0; j <= n; j++) { if (prev[j]) seen = 1; cur[j] = seen; }
      } else if (tok === '*') {
        for (let j = 0; j <= n; j++) {
          cur[j] = prev[j] || (j > 0 && text[j - 1] !== '/' && cur[j - 1]) ? 1 : 0;
        }
      } else {
        for (let j = 1; j <= n; j++) {
          if (prev[j - 1] && (tok === '?' ? text[j - 1] !== '/' : text[j - 1] === tok)) cur[j] = 1;
        }
      }
      prev = cur;
    }
    return Boolean(prev[n]);
  }`,
  fixOffByOneBinarySearch: `function lowerBoundRange(nums, target) {
    const bound = (left) => {
      let lo = 0, hi = nums.length - 1, ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (nums[mid] === target) { ans = mid; if (left) hi = mid - 1; else lo = mid + 1; }
        else if (nums[mid] < target) lo = mid + 1;
        else hi = mid - 1;
      }
      return ans;
    };
    const first = bound(true);
    return first === -1 ? [-1, -1] : [first, bound(false)];
  }`,
  mergeIntervalsWeighted: `function maxWeightNonOverlapping(intervals) {
    if (!intervals.length) return 0;
    const arr = [...intervals].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const dp = new Array(arr.length + 1).fill(0);
    for (let i = 0; i < arr.length; i++) {
      const [s, , w] = arr[i];
      let lo = 0, hi = i - 1, prev = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid][1] <= s) { prev = mid; lo = mid + 1; }
        else hi = mid - 1;
      }
      dp[i + 1] = Math.max(dp[i], w + dp[prev + 1]);
    }
    return dp[arr.length];
  }`,
  parseIniStrict: `function parseIni(text) {
    const root = {};
    let target = root;
    const bad = new Set(['__proto__', 'constructor', 'prototype']);
    for (const rawLine of String(text).split(/\\r?\\n/)) {
      let inQuote = false, stripped = '';
      for (let i = 0; i < rawLine.length; i++) {
        const ch = rawLine[i];
        if (ch === '"') inQuote = !inQuote;
        if (!inQuote && (ch === ';' || ch === '#')) break;
        stripped += ch;
      }
      const line = stripped.trim();
      if (!line) continue;
      if (line.startsWith('[') && line.endsWith(']')) {
        const sec = line.slice(1, -1).trim();
        if (!sec || bad.has(sec)) continue;
        if (!Object.prototype.hasOwnProperty.call(root, sec)) root[sec] = {};
        target = root[sec];
        continue;
      }
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      if (!k || bad.has(k)) continue;
      let v = line.slice(eq + 1).trim();
      if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = v.slice(1, -1);
      target[k] = v;
    }
    return root;
  }`,
  circuitBreaker: `function simulateCircuitBreaker(threshold, cooldownMs, ops) {
    let state = 'closed', failures = 0, openUntil = 0;
    return ops.map(([kind, ts]) => {
      if (state === 'open') {
        if (ts < openUntil) return 'open';
        state = 'half-open';
      }
      if (state === 'half-open') {
        if (kind === 'ok') { state = 'closed'; failures = 0; return 'ok'; }
        state = 'open'; openUntil = ts + cooldownMs; return 'fail';
      }
      if (kind === 'ok') { failures = 0; return 'ok'; }
      failures += 1;
      if (failures >= threshold) { state = 'open'; openUntil = ts + cooldownMs; }
      return 'fail';
    });
  }`,
  formatBytesTable: `function summarizeUsage(entries) {
    const map = new Map();
    for (const e of entries) {
      const prev = map.get(e.provider) || { provider: e.provider, totalTokens: 0, costSum: 0, hasCost: false };
      prev.totalTokens += (e.inputTokens || 0) + (e.outputTokens || 0);
      if (typeof e.costUsd === 'number') { prev.costSum += e.costUsd; prev.hasCost = true; }
      map.set(e.provider, prev);
    }
    return [...map.values()]
      .sort((a, b) => b.totalTokens - a.totalTokens || a.provider.localeCompare(b.provider))
      .map((item) => ({
        provider: item.provider,
        totalTokens: item.totalTokens,
        costUsd: item.hasCost ? Math.round(item.costSum * 10000) / 10000 : null,
      }));
  }`,
};

const JS_FENCE_LANG_RE = /^(?:|js|javascript|mjs|cjs|ts|typescript)$/i;

function stripThinkBlocks(text) {
  let out = String(text ?? '');
  // Strip paired <think>...</think> blocks first (case-insensitive, multiline)
  out = out.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '');
  // Strip leading unmatched ...</think> prefix (e.g. when opening tag was omitted)
  out = out.replace(/^[\s\S]*?<\/think>/i, '');
  // Strip trailing unclosed <think>... block
  out = out.replace(/<think\b[^>]*>[\s\S]*$/i, '');
  return out;
}

function stripEsmExports(code, fnName) {
  let out = String(code ?? '');
  // Named `export default [async] function [*] name` or `export default class Name`
  out = out.replace(/^([ \t]*)export\s+default\s+(?=(?:async\s+)?function(?:\s*\*)?\s+[a-zA-Z_$]|class\s+[a-zA-Z_$])/gm, '$1');
  // Anonymous `export default [async] function(` when fnName is known
  if (fnName) {
    out = out.replace(/^([ \t]*)export\s+default\s+(async\s+)?function(\s*\*?\s*)\(/gm, `$1$2function$3 ${fnName}(`);
  }
  // Leading `export` on function/const/let/var/class declarations
  out = out.replace(/^([ \t]*)export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '$1');
  // Standalone `export default ident;` or `export { ... };`
  out = out.replace(/^[ \t]*export\s+default\s+[a-zA-Z_$][\w$]*\s*;?[ \t]*$/gm, '');
  out = out.replace(/^[ \t]*export\s*\{[^}]*\}\s*;?[ \t]*$/gm, '');
  return out.trim();
}

export function extractCode(reply, fnName) {
  const cleaned = stripThinkBlocks(reply);
  const blocks = [];
  const fenceRe = /```([a-z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/gi;
  let match;
  while ((match = fenceRe.exec(cleaned)) !== null) {
    const lang = match[1] ?? '';
    blocks.push({
      lang,
      isJs: JS_FENCE_LANG_RE.test(lang),
      code: match[2].trim(),
    });
  }

  let selected = cleaned;
  if (blocks.length > 0) {
    if (fnName) {
      const escaped = String(fnName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const defRe = new RegExp(`(?:^|[;\\n])\\s*(?:export\\s+(?:default\\s+)?)?(?:(?:async\\s+)?function(?:\\s*\\*)?|const|let|var|class)\\s+${escaped}\\b`);
      const mentionRe = new RegExp(`\\b${escaped}\\b`);
      const jsDefs = blocks.filter((b) => b.isJs && defRe.test(b.code));
      const anyDefs = blocks.filter((b) => defRe.test(b.code));
      const jsMentions = blocks.filter((b) => b.isJs && mentionRe.test(b.code));
      const jsBlocks = blocks.filter((b) => b.isJs);
      const chosen = jsDefs[jsDefs.length - 1]
        ?? anyDefs[anyDefs.length - 1]
        ?? jsMentions[0]
        ?? jsBlocks[0]
        ?? blocks[0];
      selected = chosen.code;
    } else {
      const firstJs = blocks.find((b) => b.isJs);
      if (firstJs) selected = firstJs.code;
    }
  }

  return stripEsmExports(selected, fnName);
}

export function grade(code, task, timeoutMs = 2000) {
  try {
    const context = vm.createContext({});
    vm.runInContext(
      `${code}\n;globalThis.__fn = typeof ${task.fn} === 'function' ? ${task.fn} : undefined;`,
      context,
      { timeout: timeoutMs },
    );
    if (typeof context.__fn !== 'function') return false;
    const norm = (value) => JSON.stringify(value, (_k, item) => (typeof item === 'number' && Number.isNaN(item) ? 'NaN' : item));
    return task.tests.every(([input, expected]) => {
      context.__input = JSON.parse(JSON.stringify(input));
      const callExpr = task.spread ? 'globalThis.__fn(...globalThis.__input)' : 'globalThis.__fn(globalThis.__input)';
      const out = vm.runInContext(callExpr, context, { timeout: timeoutMs });
      return norm(out) === norm(expected);
    });
  } catch {
    return false;
  }
}

export function passAtK(passes, attempts) {
  if (!attempts) return 0;
  return Number((passes / attempts).toFixed(4));
}

export function percentile(sortedValues, p) {
  if (!sortedValues.length) return null;
  const idx = Math.min(sortedValues.length - 1, Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1));
  return sortedValues[idx];
}

export function computeSummary(models, results) {
  return models.map((model) => {
    const own = results.filter((entry) => entry.model === model);
    const done = own.filter((entry) => !entry.error);
    const sortedMs = done.map((entry) => entry.ms).sort((a, b) => a - b);
    const passed = done.filter((entry) => entry.pass).length;
    const byTier = {};
    for (const tier of ['easy', 'medium', 'hard', 'adversarial']) {
      const subset = own.filter((entry) => entry.tier === tier);
      if (subset.length) {
        byTier[tier] = { passed: subset.filter((entry) => entry.pass).length, total: subset.length };
      }
    }
    return {
      model,
      attempts: own.length,
      errors: own.length - done.length,
      passed,
      passRate: passAtK(passed, own.length),
      medianMs: sortedMs.length ? sortedMs[Math.floor(sortedMs.length / 2)] : null,
      p95Ms: percentile(sortedMs, 95),
      tokens: done.reduce((sum, entry) => sum + (entry.tokens ?? 0), 0),
      promptTokens: done.reduce((sum, entry) => sum + (entry.promptTokens ?? 0), 0),
      reasoningTokens: done.reduce((sum, entry) => sum + (entry.reasoningTokens ?? 0), 0),
      cacheReadTokens: done.reduce((sum, entry) => sum + (entry.cacheReadTokens ?? 0), 0),
      byTier,
    };
  });
}

export function renderMarkdownReport(report) {
  const lines = [
    `## Benchmark Suite v2 (${report.date}, ${report.tasks.length} tasks × ${report.runs} run${report.runs === 1 ? '' : 's'})`,
    '',
    '| Model | Passed | Pass@1 | Median latency | P95 latency | Completion tok | Reasoning tok | Cache hit tok |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const row of report.summary) {
    lines.push(
      `| ${row.model} | ${row.passed} / ${row.attempts} | ${(row.passRate * 100).toFixed(1)}% | ${row.medianMs !== null ? `${row.medianMs} ms` : '—'} | ${row.p95Ms !== null ? `${row.p95Ms} ms` : '—'} | ${row.tokens} | ${row.reasoningTokens} | ${row.cacheReadTokens} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}

export function runSelfTest(tasks = TASKS, solutions = REFERENCE_SOLUTIONS) {
  const details = tasks.map((task) => {
    const sol = solutions[task.id];
    const started = Date.now();
    const pass = Boolean(sol && grade(extractCode(sol, task.fn), task));
    return { id: task.id, tier: task.tier, category: task.category, pass, ms: Date.now() - started };
  });
  return {
    total: details.length,
    passed: details.filter((d) => d.pass).length,
    details,
  };
}

export async function runWithConcurrency(items, concurrency, worker) {
  const limit = Number.isFinite(concurrency) ? Math.min(8, Math.max(1, Math.floor(concurrency))) : 1;
  if (!items.length) return [];
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const idx = nextIndex++;
        results[idx] = await worker(items[idx], idx);
      }
    }),
  );
  return results;
}

export function mergeBenchmarkPayload(existing, incoming) {
  if (!existing || !Array.isArray(existing.results)) {
    return incoming;
  }
  const existingResults = existing.results;
  const incomingResults = Array.isArray(incoming.results) ? incoming.results : [];

  const existingModels = Array.isArray(existing.summary) && existing.summary.length
    ? existing.summary.map((s) => s.model)
    : [...new Set(existingResults.map((r) => r.model))];
  const incomingModels = Array.isArray(incoming.summary) && incoming.summary.length
    ? incoming.summary.map((s) => s.model)
    : [...new Set(incomingResults.map((r) => r.model))];
  const allModels = [...new Set([...existingModels, ...incomingModels])];

  const incomingByModel = new Map();
  for (const row of incomingResults) {
    if (!incomingByModel.has(row.model)) incomingByModel.set(row.model, []);
    incomingByModel.get(row.model).push(row);
  }

  const mergedResults = [];
  for (const model of allModels) {
    const prevRows = existingResults.filter((r) => r.model === model);
    const nextRows = incomingByModel.get(model);
    if (!nextRows || !nextRows.length) {
      mergedResults.push(...prevRows);
      continue;
    }
    const prevMaxRun = prevRows.reduce((m, r) => Math.max(m, r.run ?? 1), 0);
    const nextMaxRun = nextRows.reduce((m, r) => Math.max(m, r.run ?? 1), 0);
    if (prevRows.length && prevMaxRun !== nextMaxRun) {
      mergedResults.push(...nextRows);
      continue;
    }
    const nextMap = new Map(nextRows.map((r) => [`${r.task}\0${r.run}`, r]));
    const seen = new Set();
    for (const row of prevRows) {
      const key = `${row.task}\0${row.run}`;
      if (nextMap.has(key)) {
        mergedResults.push(nextMap.get(key));
        seen.add(key);
      } else {
        mergedResults.push(row);
      }
    }
    for (const row of nextRows) {
      const key = `${row.task}\0${row.run}`;
      if (!seen.has(key)) mergedResults.push(row);
    }
  }

  const taskMap = new Map();
  for (const t of [...(existing.tasks ?? []), ...(incoming.tasks ?? [])]) {
    if (t && t.id && !taskMap.has(t.id)) taskMap.set(t.id, t);
  }
  const bases = [...new Set([
    ...(Array.isArray(existing.bases) ? existing.bases : existing.base ? String(existing.base).split(',').map((s) => s.trim()).filter(Boolean) : []),
    ...(Array.isArray(incoming.bases) ? incoming.bases : incoming.base ? String(incoming.base).split(',').map((s) => s.trim()).filter(Boolean) : []),
  ])];

  return {
    suiteVersion: incoming.suiteVersion ?? existing.suiteVersion ?? 2,
    date: incoming.date ?? existing.date,
    base: bases.length === 1 ? bases[0] : bases.join(', '),
    ...(bases.length > 1 ? { bases } : {}),
    runs: incoming.runs ?? existing.runs,
    tasks: [...taskMap.values()],
    summary: computeSummary(allModels, mergedResults),
    results: mergedResults,
  };
}

export function resolveCliConfig(argv = process.argv.slice(2), env = process.env) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const keyName = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[keyName] = true;
    else { args[keyName] = next; i++; }
  }
  const preset = typeof args.provider === 'string' && PROVIDER_PRESETS[args.provider]
    ? PROVIDER_PRESETS[args.provider]
    : PROVIDER_PRESETS.magpie;
  const base = String(args.base ?? preset.base).replace(/\/$/, '');
  const models = String(args.models ?? preset.defaultModel).split(',').map((s) => s.trim()).filter(Boolean);
  const runs = Math.max(1, Number(args.runs ?? 2) || 2);
  const rawConcurrency = args.concurrency === undefined || args.concurrency === true
    ? 1
    : Number(args.concurrency);
  const concurrency = Number.isFinite(rawConcurrency)
    ? Math.min(8, Math.max(1, Math.floor(rawConcurrency)))
    : 1;
  const merge = Boolean(args.merge);
  const maxTokens = Math.max(256, Number(args['max-tokens'] ?? 16384) || 16384);
  const timeoutMs = Math.max(1000, Number(args.timeout ?? 180000) || 180000);
  const key = env[preset.envKey] ?? env.BENCH_API_KEY ?? 'none';
  const tierFilter = typeof args.tier === 'string' ? new Set(args.tier.split(',').map((s) => s.trim())) : null;
  const catFilter = typeof args.category === 'string' ? new Set(args.category.split(',').map((s) => s.trim())) : null;
  const taskFilter = typeof args.tasks === 'string' ? new Set(args.tasks.split(',').map((s) => s.trim())) : null;
  const selectedTasks = TASKS.filter((t) =>
    (!tierFilter || tierFilter.has(t.tier))
    && (!catFilter || catFilter.has(t.category))
    && (!taskFilter || taskFilter.has(t.id)),
  );
  return { args, base, models, runs, concurrency, merge, maxTokens, timeoutMs, key, selectedTasks };
}

async function ask(base, key, model, prompt, timeoutMs, maxTokens = 16384) {
  const started = Date.now();
  const response = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      messages: [
        {
          role: 'user',
          content: `${prompt}\nReply with one JavaScript code block containing only the function (plain JavaScript, no imports, no explanation).`,
        },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`${model}: HTTP ${response.status}`);
  const json = await response.json();
  const usage = json.usage ?? {};
  return {
    reply: json.choices?.[0]?.message?.content ?? '',
    ms: Date.now() - started,
    tokens: usage.completion_tokens ?? 0,
    promptTokens: usage.prompt_tokens ?? 0,
    reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? 0,
    cacheReadTokens: usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? 0,
  };
}

async function main() {
  const { args, base, models, runs, concurrency, merge, maxTokens, timeoutMs, key, selectedTasks } = resolveCliConfig();
  if (args.help) {
    console.log(`Agent HQ Benchmark Suite v2 (${TASKS.length} tiered tasks)
Usage: node scripts/benchmark.mjs [options]
  --provider magpie|deepseek|openrouter|openai|ollama
  --base URL             Override OpenAI-compatible base URL (default: ${base})
  --models m1,m2         Comma-separated model IDs
  --runs N               Runs per task (default: 2)
  --concurrency N        Concurrent tasks per model, 1..8 (default: 1)
  --merge                Merge results into existing --out JSON instead of overwriting
  --max-tokens N         Max completion tokens per request (default: 16384)
  --tier a,b             Filter tiers: easy,medium,hard,adversarial
  --category a,b         Filter categories: algorithms,parsing,bugfix,security,concurrency,architecture
  --tasks id1,id2        Run only selected task IDs
  --timeout MS           Per-request timeout ms (default: 180000)
  --out FILE             Write JSON report (default: docs/benchmark-results.json)
  --markdown FILE        Write Markdown report table
  --self-test            Run built-in reference solutions in the vm sandbox (no network)`);
    return;
  }
  if (args['self-test']) {
    const check = runSelfTest(selectedTasks);
    for (const d of check.details) console.log(`${d.pass ? 'PASS' : 'FAIL'}  ${d.tier.padEnd(11)}  ${d.id}  (${d.ms}ms)`);
    console.log(`Self-test: ${check.passed}/${check.total} passed.`);
    if (check.passed !== check.total) process.exit(1);
    return;
  }

  const results = [];
  for (const model of models) {
    const jobs = [];
    for (const task of selectedTasks) {
      for (let run = 1; run <= runs; run += 1) {
        jobs.push({ task, run });
      }
    }
    const modelResults = await runWithConcurrency(jobs, concurrency, async ({ task, run }) => {
      try {
        const { reply, ms, tokens, promptTokens, reasoningTokens, cacheReadTokens } = await ask(base, key, model, task.prompt, timeoutMs, maxTokens);
        const pass = grade(extractCode(reply, task.fn), task);
        console.log(`${pass ? 'PASS' : 'FAIL'}  ${model}  ${task.id}#${run}  ${ms}ms  ${tokens}tok`);
        return { model, task: task.id, tier: task.tier, category: task.category, run, pass, ms, tokens, promptTokens, reasoningTokens, cacheReadTokens };
      } catch (error) {
        console.log(`ERR   ${model}  ${task.id}#${run}  ${error.message}`);
        return { model, task: task.id, tier: task.tier, category: task.category, run, pass: false, ms: 0, tokens: 0, error: String(error.message ?? error) };
      }
    });
    results.push(...modelResults);
  }

  const summary = computeSummary(models, results);
  let payload = {
    suiteVersion: 2,
    date: new Date().toISOString().slice(0, 10),
    base,
    runs,
    tasks: selectedTasks.map((task) => ({ id: task.id, tier: task.tier, category: task.category })),
    summary,
    results,
  };
  const outPath = args.out ? path.resolve(String(args.out)) : new URL('../docs/benchmark-results.json', import.meta.url);
  if (merge && fs.existsSync(outPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      payload = mergeBenchmarkPayload(existing, payload);
    } catch {
      // Fall back to incoming payload if existing file is unreadable/corrupt
    }
  }
  console.table(payload.summary.map(({ byTier: _bt, ...rest }) => rest));
  fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`);
  if (args.markdown) {
    fs.writeFileSync(path.resolve(String(args.markdown)), renderMarkdownReport(payload));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
