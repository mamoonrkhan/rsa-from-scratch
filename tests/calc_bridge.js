// Runs docs/calculator.js under Node for tests/test_calculator.py.
// Reads a JSON list of requests on stdin and prints a JSON list of answers.
'use strict';
const C = require('../docs/calculator.js');

const B = (s) => BigInt(s);
const S = (x) => (Array.isArray(x) ? x.map(S) : typeof x === 'bigint' ? x.toString() : x);

let input = '';
process.stdin.on('data', (d) => { input += d; });
process.stdin.on('end', async () => {
  const out = [];
  for (const r of JSON.parse(input)) {
    if (r.op === 'eval') {
      try {
        const res = await C.evaluateExpr(r.expr, { ans: r.ans === undefined ? null : BigInt(r.ans) });
        out.push(res.value !== undefined ? { value: res.value.toString(), notes: res.notes } : { text: res.text });
      } catch (e) {
        out.push({ error: e.message });
      }
      continue;
    }
    out.push(answer(r));
  }
  process.stdout.write(JSON.stringify(out));
});

function answer(r) {
  {
    try {
      switch (r.op) {
        case 'is_prime': return C.isProbablePrime(B(r.n));
        case 'mod_pow': return S(C.modPow(B(r.b), B(r.e), B(r.m)));
        case 'mod_inverse': return S(C.modInverse(B(r.a), B(r.m)));
        case 'gcd': return S(C.gcd(B(r.a), B(r.b)));
        case 'keys': { const k = C.makeKeys(B(r.p), B(r.q), B(r.e)); return { n: S(k.n), d: S(k.d) }; }
        case 'lock_text': return S(C.lock(C.textToBlocks(r.text, B(r.n)), B(r.n), B(r.e)));
        case 'unlock_text': return C.blocksToText(C.unlock(r.blocks.map(B), B(r.n), B(r.d)));
        default: throw new Error(`unknown op ${r.op}`);
      }
    } catch (e) {
      return { error: e.message };
    }
  }
}
