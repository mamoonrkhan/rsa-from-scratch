// The RSA calculator: make keys, lock and unlock messages, and try the number tools.
// The math at the top is plain functions with no page code, so tests/test_calculator.py can
// run it under Node and check it against the Python library.
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- number theory (BigInt)

  const mod = (a, m) => { const r = a % m; return r < 0n ? r + m : r; };
  const bitLength = (n) => (n === 0n ? 0 : n.toString(2).length);

  function gcd(a, b) {
    a = a < 0n ? -a : a;
    b = b < 0n ? -b : b;
    while (b) [a, b] = [b, a % b];
    return a;
  }

  // Returns {g, x, y} with a*x + b*y = g = gcd(a, b).
  function extendedGcd(a, b) {
    let [r0, r1] = [a, b], [x0, x1] = [1n, 0n], [y0, y1] = [0n, 1n];
    while (r1) {
      const q = r0 / r1;
      [r0, r1] = [r1, r0 - q * r1];
      [x0, x1] = [x1, x0 - q * x1];
      [y0, y1] = [y1, y0 - q * y1];
    }
    return { g: r0, x: x0, y: y0 };
  }

  function modInverse(a, m) {
    const { g, x } = extendedGcd(mod(a, m), m);
    if (g !== 1n) throw new Error(`${a} has no inverse mod ${m}, because they share the factor ${g}`);
    return mod(x, m);
  }

  function modPow(base, exp, m) {
    if (exp < 0n) throw new Error('the power must not be negative');
    if (m === 1n) return 0n;
    let result = 1n;
    base = mod(base, m);
    while (exp > 0n) {
      if (exp & 1n) result = (result * base) % m;
      base = (base * base) % m;
      exp >>= 1n;
    }
    return result;
  }

  const SMALL_PRIMES = (() => {
    const out = [];
    const sieve = new Uint8Array(1000);
    for (let i = 2; i < 1000; i++) {
      if (sieve[i]) continue;
      out.push(BigInt(i));
      for (let j = i * i; j < 1000; j += i) sieve[j] = 1;
    }
    return out;
  })();

  function randomBits(bits) {
    const bytes = new Uint8Array(Math.ceil(bits / 8));
    globalThis.crypto.getRandomValues(bytes);
    let x = 0n;
    for (const b of bytes) x = (x << 8n) | BigInt(b);
    return x >> BigInt(bytes.length * 8 - bits);
  }

  function randomBelow(n) {  // uniform in [0, n)
    const bits = bitLength(n);
    for (;;) {
      const x = randomBits(bits);
      if (x < n) return x;
    }
  }

  // Miller-Rabin. The first 13 prime bases make it exact for every n below 3.3 × 10^24;
  // above that, extra random bases make a wrong answer astronomically unlikely.
  function isProbablePrime(n, extraRounds = 16) {
    if (n < 2n) return false;
    for (const p of SMALL_PRIMES) {
      if (n === p) return true;
      if (n % p === 0n) return false;
    }
    let d = n - 1n, s = 0;
    while ((d & 1n) === 0n) { d >>= 1n; s++; }
    const witness = (a) => {
      let x = modPow(a, d, n);
      if (x === 1n || x === n - 1n) return false;
      for (let i = 1; i < s; i++) {
        x = (x * x) % n;
        if (x === n - 1n) return false;
      }
      return true;  // a proves n is composite
    };
    for (const a of SMALL_PRIMES.slice(0, 13)) if (witness(a)) return false;
    if (n < 3317044064679887385961981n) return true;
    for (let i = 0; i < extraRounds; i++) if (witness(2n + randomBelow(n - 3n))) return false;
    return true;
  }

  function smallestFactor(n) {
    for (const p of SMALL_PRIMES) if (n % p === 0n && n !== p) return p;
    return null;
  }

  // A random prime with exactly `bits` bits. `pause` lets the page stay responsive while searching.
  async function randomPrime(bits, pause = () => Promise.resolve()) {
    if (bits < 2) throw new Error('a prime needs at least 2 bits');
    for (let tries = 1; ; tries++) {
      const candidate = randomBits(bits) | (1n << BigInt(bits - 1)) | 1n;
      if (bits === 2) return 3n;
      if (isProbablePrime(candidate)) return candidate;
      if (tries % 20 === 0) await pause();
    }
  }

  // ---------------------------------------------------------------- keys and messages

  // Builds a key pair from p, q and e, or throws an Error with a plain explanation.
  function makeKeys(p, q, e) {
    for (const [name, x] of [['p', p], ['q', q]]) {
      if (x < 2n || !isProbablePrime(x)) {
        const f = x >= 2n ? smallestFactor(x) : null;
        throw new Error(`${name} isn't prime${f ? ` (it divides by ${f})` : ''}.`);
      }
    }
    if (p === q) throw new Error('p and q have to be different primes.');
    const n = p * q;
    const phi = (p - 1n) * (q - 1n);
    if (e < 2n || e >= phi) throw new Error(`e has to be between 2 and φ(n) − 1 = ${phi - 1n}.`);
    const g = gcd(e, phi);
    if (g !== 1n) {
      let suggestion = e + 1n;
      while (gcd(suggestion, phi) !== 1n) suggestion += 1n;
      throw new Error(`e = ${e} shares the factor ${g} with φ(n), so there's no matching d. Try e = ${suggestion}.`);
    }
    return { p, q, e, n, phi, d: modInverse(e, phi) };
  }

  // Text is turned into numbers using its UTF-8 bytes. Each block has to be smaller than n,
  // so a block holds as many whole bytes as fit below n, and long messages use several blocks.
  function bytesPerBlock(n) { return Math.floor((bitLength(n) - 1) / 8); }

  function textToBlocks(text, n) {
    const size = bytesPerBlock(n);
    if (size < 1) throw new Error('This key is too small to lock text. n has to be at least 256.');
    const bytes = new TextEncoder().encode(text);
    if (bytes.includes(0)) throw new Error('The message contains a zero byte (a NUL character), which this calculator can\'t lock.');
    const blocks = [];
    for (let i = 0; i < bytes.length; i += size) {
      let x = 0n;
      for (const b of bytes.subarray(i, i + size)) x = (x << 8n) | BigInt(b);
      blocks.push(x);
    }
    return blocks;
  }

  function blocksToText(blocks) {
    const bytes = [];
    for (let x of blocks) {
      const chunk = [];
      while (x > 0n) { chunk.unshift(Number(x & 255n)); x >>= 8n; }
      bytes.push(...chunk);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
  }

  const lock = (blocks, n, e) => blocks.map((m) => {
    if (m >= n) throw new Error('Every number you lock has to be smaller than n.');
    return modPow(m, e, n);
  });
  const unlock = (blocks, n, d) => blocks.map((c) => modPow(c, d, n));

  // Reads one whole number, ignoring spaces, commas and underscores ("1,234 567").
  function parseNumber(text, what = 'that') {
    const clean = String(text).replace(/[\s,_]/g, '');
    if (!/^-?\d+$/.test(clean)) throw new Error(`${what} has to be a whole number.`);
    return BigInt(clean);
  }

  // Reads a list of numbers separated by spaces, commas or new lines.
  function parseList(text) {
    const parts = String(text).split(/[\s,;]+/).filter(Boolean);
    if (!parts.length) throw new Error('Paste the locked numbers first.');
    return parts.map((t) => {
      if (!/^\d+$/.test(t)) throw new Error(`"${t.slice(0, 20)}" isn't a whole number.`);
      return BigInt(t);
    });
  }

  // ---------------------------------------------------------------- the keypad calculator

  // Whole-number arithmetic with no size limit, plus the number theory RSA uses.
  //   + − × ÷   ( )   ^ (power)   mod   gcd(a, b)   lcm(a, b)   inv(a, n)   φ(n)   prime?(n)   factor(n)
  // "a ^ b mod n" is worked out by repeated squaring, so it's fast even for huge numbers.

  class CalcError extends Error {}

  function tokenizeExpr(src) {
    const s = String(src).replace(/[×*·]/g, '*').replace(/[÷/]/g, '/').replace(/[−–]/g, '-').replace(/%/g, ' mod ');
    const toks = [];
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (/\d/.test(c)) {
        let j = i;
        while (j < s.length && /[\d_]/.test(s[j])) j++;
        toks.push({ t: 'num', v: BigInt(s.slice(i, j).replace(/_/g, '')) });
        i = j;
        continue;
      }
      if (/[A-Za-zφ]/.test(c)) {
        let j = i;
        while (j < s.length && /[A-Za-z0-9φ?]/.test(s[j])) j++;
        const word = s.slice(i, j).toLowerCase();
        toks.push(word === 'mod' ? { t: 'op', v: 'mod' } : { t: 'name', v: word });
        i = j;
        continue;
      }
      if ('+-*/^(),'.includes(c)) { toks.push({ t: 'op', v: c }); i++; continue; }
      throw new CalcError(`I don't understand "${c}".`);
    }
    return toks;
  }

  const FUNCTIONS = {
    gcd: 'gcd', lcm: 'lcm', inv: 'inv', inverse: 'inv', 'φ': 'phi', phi: 'phi', totient: 'phi',
    'prime?': 'prime', prime: 'prime', isprime: 'prime', factor: 'factor', factors: 'factor',
  };

  // Precedence, loosest first: + −, then × ÷ mod, then unary minus, then ^ (which groups to the right).
  function parseExpr(src) {
    const toks = tokenizeExpr(src);
    if (!toks.length) throw new CalcError('Type a calculation first.');
    let k = 0;
    const peek = (v) => toks[k] && toks[k].t === 'op' && toks[k].v === v;
    const what = (tok) => (!tok ? 'the end' : tok.t === 'num' ? tok.v.toString() : `"${tok.v}"`);
    function expr() {
      let a = term();
      while (peek('+') || peek('-')) { const op = toks[k++].v; a = { k: 'bin', op, a, b: term() }; }
      return a;
    }
    function term() {
      let a = unary();
      while (peek('*') || peek('/') || peek('mod')) { const op = toks[k++].v; a = { k: 'bin', op, a, b: unary() }; }
      return a;
    }
    function unary() {
      if (peek('-')) { k++; return { k: 'neg', a: unary() }; }
      if (peek('+')) { k++; return unary(); }
      return power();
    }
    function power() {
      const a = atom();
      if (peek('^')) { k++; return { k: 'bin', op: '^', a, b: unary() }; }
      return a;
    }
    function atom() {
      const tok = toks[k++];
      if (!tok) throw new CalcError('The calculation stops too early. Is a number missing at the end?');
      if (tok.t === 'num') return { k: 'num', v: tok.v };
      if (tok.t === 'name') {
        if (tok.v === 'ans') return { k: 'ans' };
        const f = FUNCTIONS[tok.v];
        if (!f) throw new CalcError(`"${tok.v}" isn't something this calculator knows. Try gcd, lcm, inv, φ, prime? or factor.`);
        if (!peek('(')) throw new CalcError(`Put the numbers for ${tok.v} in brackets, like ${tok.v}(12, 18).`);
        k++;
        const args = [expr()];
        while (peek(',')) { k++; args.push(expr()); }
        if (!peek(')')) throw new CalcError(`Expected ")" after the numbers for ${tok.v}, but found ${what(toks[k])}.`);
        k++;
        return { k: 'call', f, name: tok.v, args };
      }
      if (tok.t === 'op' && tok.v === '(') {
        const e = expr();
        if (!peek(')')) throw new CalcError(`A bracket was opened but not closed (found ${what(toks[k])}).`);
        k++;
        return e;
      }
      throw new CalcError(`Expected a number but found ${what(tok)}.`);
    }
    const tree = expr();
    if (k < toks.length) throw new CalcError(`Didn't expect ${what(toks[k])} there.`);
    return tree;
  }

  const MAX_BITS = 1000000;  // about 300,000 digits: bigger than that, ask for "mod n"

  // Splits n into primes by trial division. `progress` is called now and then so a page can update.
  async function factorize(n, { limit = 10000000n, progress = null } = {}) {
    if (n < 2n) throw new CalcError('Factoring needs a whole number of at least 2.');
    const found = [];
    let x = n, d = 2n, steps = 0;
    while (d * d <= x) {
      if (x % d === 0n) { found.push(d); x /= d; continue; }
      d += d === 2n ? 1n : 2n;
      if (d > limit) return { found, rest: x, complete: false, triedUpTo: limit };
      if (++steps % 100000 === 0 && progress) await progress(d);
    }
    found.push(x);
    return { found, rest: 1n, complete: true };
  }

  const groupPowers = (ps) => {
    const counts = new Map();
    for (const p of ps) counts.set(p, (counts.get(p) || 0) + 1);
    return [...counts].map(([p, e]) => (e > 1 ? `${p}^${e}` : `${p}`)).join(' × ');
  };

  // Returns { value } for a number, or { text } for answers like factor() that aren't a single number.
  // `notes` collects explanations worth showing, like a remainder that ÷ dropped.
  async function evaluateExpr(src, { ans = null, progress = null } = {}) {
    const tree = parseExpr(src);
    const notes = [];
    const onlyAtTop = (name) => { throw new CalcError(`${name}(...) gives an answer in words, so use it on its own, not inside a bigger calculation.`); };

    async function num(t, top = false) {
      switch (t.k) {
        case 'num': return t.v;
        case 'ans':
          if (ans === null) throw new CalcError('"ans" means the previous answer, and there isn\'t one yet.');
          return ans;
        case 'neg': return -(await num(t.a));
        case 'bin': {
          if (t.op === 'mod' && t.a.k === 'bin' && t.a.op === '^') {  // a ^ b mod n, by repeated squaring
            const [b, e, m] = [await num(t.a.a), await num(t.a.b), await num(t.b)];
            if (m <= 0n) throw new CalcError('mod needs a positive number on its right.');
            if (e < 0n) return modInverse(modPow(b, -e, m), m);
            return modPow(b, e, m);
          }
          const a = await num(t.a), b = await num(t.b);
          switch (t.op) {
            case '+': return a + b;
            case '-': return a - b;
            case '*': return a * b;
            case '/': {
              if (b === 0n) throw new CalcError('You can\'t divide by 0.');
              const q = a / b, r = a % b;
              if (r !== 0n) notes.push(`${a} ÷ ${b} isn't a whole number. This calculator gives the whole part, ${q}, with remainder ${r}. Use mod to get the remainder.`);
              return q;
            }
            case 'mod':
              if (b <= 0n) throw new CalcError('mod needs a positive number on its right.');
              return mod(a, b);
            case '^': {
              if (b < 0n) throw new CalcError('Negative powers aren\'t whole numbers. With "mod n" after them they are: try 3 ^ -1 mod 7.');
              const bits = BigInt(bitLength(a < 0n ? -a : a)) * b;
              if (bits > BigInt(MAX_BITS)) {
                throw new CalcError(`That answer would have about ${(bits * 30103n / 100000n).toLocaleString('en-US')} digits. Add "mod n" to keep it small, like ${a} ^ ${b} mod 1000.`);
              }
              return a ** b;
            }
            default: throw new Error(t.op);
          }
        }
        case 'call': {
          const args = [];
          for (const x of t.args) args.push(await num(x));
          const need = (count) => {
            if (args.length !== count) throw new CalcError(`${t.name} takes ${count} number${count === 1 ? '' : 's'}, like ${t.name}(${count === 1 ? '91' : '12, 18'}).`);
          };
          switch (t.f) {
            case 'gcd':
              if (args.length < 2) throw new CalcError('gcd needs at least two numbers, like gcd(12, 18).');
              return args.reduce(gcd);
            case 'lcm':
              if (args.length < 2) throw new CalcError('lcm needs at least two numbers, like lcm(4, 6).');
              return args.reduce((x, y) => (x === 0n || y === 0n ? 0n : (x < 0n ? -x : x) / gcd(x, y) * (y < 0n ? -y : y)));
            case 'inv': {
              need(2);
              const [a, m] = args;
              if (m <= 1n) throw new CalcError('inv(a, n) needs n bigger than 1.');
              if (gcd(a, m) !== 1n) throw new CalcError(`${a} has no inverse mod ${m}, because they share the factor ${gcd(a, m)}.`);
              const x = modInverse(a, m);
              notes.push(`Check: ${a} × ${x} mod ${m} = 1.`);
              return x;
            }
            case 'phi': {
              need(1);
              const [n] = args;
              if (n < 1n) throw new CalcError('φ(n) needs n of at least 1.');
              if (n === 1n) return 1n;
              const f = await factorize(n, { progress });
              if (!f.complete) throw new CalcError(`Working out φ(${n}) means factoring it, and that took too long. That's exactly why RSA keeps p and q secret.`);
              let phi = n;
              for (const p of new Set(f.found)) phi = (phi / p) * (p - 1n);
              notes.push(`From ${n} = ${groupPowers(f.found)}.`);
              return phi;
            }
            case 'prime': {
              need(1);
              if (!top) onlyAtTop(t.name);
              const [n] = args;
              if (n < 2n) return { text: `${n} is not prime.` };
              if (!isProbablePrime(n)) {
                const small = smallestFactor(n);
                return { text: `${n} is not prime${small ? `: it divides by ${small}` : ''}.` };
              }
              return { text: `${n} is prime.` };
            }
            case 'factor': {
              need(1);
              if (!top) onlyAtTop(t.name);
              const [n] = args;
              if (n < 2n) throw new CalcError('factor needs a whole number of at least 2.');
              if (isProbablePrime(n)) return { text: `${n} is prime, so it doesn't split any further.` };
              const f = await factorize(n, { progress });
              if (f.complete) return { text: `${n} = ${groupPowers(f.found)}` };
              return { text: `Gave up after trying every divisor up to ${f.triedUpTo.toLocaleString('en-US')}.`
                + (f.found.length ? ` So far: ${groupPowers(f.found)} × ${f.rest}.` : '')
                + ` The rest might be two huge primes, and finding them this way would take far too long. That's what keeps RSA safe.` };
            }
            default: throw new Error(t.f);
          }
        }
        default: throw new Error(t.k);
      }
    }

    const result = await num(tree, true);
    return typeof result === 'bigint' ? { value: result, notes } : { text: result.text, notes };
  }

  const api = {
    mod, bitLength, gcd, extendedGcd, modInverse, modPow, isProbablePrime, randomPrime, makeKeys,
    bytesPerBlock, textToBlocks, blocksToText, lock, unlock, parseNumber, parseList,
    CalcError, parseExpr, evaluateExpr, factorize,
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.RSACalc = api;

  // ---------------------------------------------------------------- the page

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const digits = (x) => `${x.toString().length} digit${x.toString().length === 1 ? '' : 's'}`;
  const pause = () => new Promise((r) => setTimeout(r, 0));

  const counted = new Set();
  function track(name) {
    if (counted.has(name) || !window.goatcounter || !window.goatcounter.count) return;
    counted.add(name);
    window.goatcounter.count({ path: name, title: name, event: true });
  }

  function show(id, html, kind) {
    const el = $(id);
    el.innerHTML = html;
    el.hidden = !html;
    el.classList.toggle('error', kind === 'error');
    if (html) { el.classList.remove('changed'); void el.offsetWidth; el.classList.add('changed'); }
  }

  // Number fields grow to fit long numbers.
  function fit(el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; }
  function setField(id, value) { const el = $(id); el.value = String(value); fit(el); }
  document.querySelectorAll('textarea').forEach((el) => el.addEventListener('input', () => fit(el)));

  // ---- 1. make keys
  function makeFromFields() {
    try {
      const k = makeKeys(parseNumber($('p').value, 'p'), parseNumber($('q').value, 'q'), parseNumber($('e').value, 'e'));
      show('key-error', '');
      show('key-out', `
        <table class="key-table">
          <tr><th>n = p × q</th><td>${k.n}</td><td class="note">${bitLength(k.n)} bits, ${digits(k.n)}</td></tr>
          <tr><th>φ(n) = (p − 1)(q − 1)</th><td>${k.phi}</td><td></td></tr>
          <tr><th>d = e<sup>−1</sup> mod φ(n)</th><td>${k.d}</td><td class="note">check: e × d mod φ(n) = ${(k.e * k.d) % k.phi}</td></tr>
        </table>
        <p><b>Public key</b> (share it): n and e = ${k.e}. <b>Private key</b> (keep it secret): n and d.</p>
        <p class="note">Copied into steps 2 and 3 for you.</p>`);
      setField('lock-n', k.n); setField('lock-e', k.e);
      setField('unlock-n', k.n); setField('unlock-d', k.d);
      track('event: calculator made keys');
    } catch (err) {
      show('key-out', '');
      show('key-error', esc(err.message), 'error');
    }
  }

  async function randomKeys() {
    const bits = Number($('bits').value);
    const button = $('random-keys');
    button.disabled = true;
    const label = button.textContent;
    button.textContent = bits >= 1024 ? 'Searching for primes… (a few seconds)' : 'Searching…';
    show('key-error', '');
    await pause();
    try {
      const e = 65537n;
      let p, q;
      do {
        p = await randomPrime(bits / 2, pause);
        q = await randomPrime(bits - bits / 2, pause);
      } while (p === q || gcd(e, (p - 1n) * (q - 1n)) !== 1n || (bits >= 32 && bitLength(p * q) !== bits));
      setField('p', p); setField('q', q);
      setField('e', bits >= 32 ? 65537 : smallE(p, q));
      makeFromFields();
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }

  // For tiny keys, 65537 is bigger than φ(n), so use the smallest e that works instead.
  function smallE(p, q) {
    const phi = (p - 1n) * (q - 1n);
    let e = 3n;
    while (gcd(e, phi) !== 1n) e += 2n;
    return e;
  }

  // ---- 2. lock
  function lockMessage() {
    try {
      const n = parseNumber($('lock-n').value, 'n'), e = parseNumber($('lock-e').value, 'e');
      const asNumber = $('lock-mode').value === 'number';
      const message = $('lock-text').value;
      if (!message.trim()) throw new Error('Type a message to lock first.');
      const blocks = asNumber ? [parseNumber(message, 'The message')] : textToBlocks(message, n);
      const locked = lock(blocks, n, e);
      setField('lock-out', locked.join('\n'));
      $('lock-result').hidden = false;
      show('lock-error', '');
      show('lock-note', asNumber
        ? `Locked ${blocks[0]} as ${locked[0]}.`
        : `"${esc(message.length > 40 ? message.slice(0, 40) + '…' : message)}" became ${blocks.length} number${blocks.length === 1 ? '' : 's'}`
          + (blocks.length > 1 ? `, because each one has to be smaller than n (this key fits ${bytesPerBlock(n)} byte${bytesPerBlock(n) === 1 ? '' : 's'} of text per number)` : '')
          + '. Anyone can do this part: it only uses the public key.');
      setField('unlock-in', locked.join('\n'));
      $('unlock-mode').value = $('lock-mode').value;
      track('event: calculator locked a message');
    } catch (err) {
      $('lock-result').hidden = true;
      show('lock-error', esc(err.message), 'error');
    }
  }

  // ---- 3. unlock
  function unlockMessage() {
    try {
      const n = parseNumber($('unlock-n').value, 'n'), d = parseNumber($('unlock-d').value, 'd');
      const blocks = parseList($('unlock-in').value);
      if (blocks.some((c) => c >= n)) throw new Error('One of the locked numbers is bigger than n, so it wasn\'t locked with this key.');
      const opened = unlock(blocks, n, d);
      show('unlock-error', '');
      if ($('unlock-mode').value === 'number') {
        show('unlock-out', `<span class="result">${opened.join(', ')}</span>`);
      } else {
        const text = blocksToText(opened);
        show('unlock-out', `<span class="result">${esc(text)}</span>`
          + (text.includes('�') ? '<br><span class="note">Some of that is garbled. That usually means the private key doesn\'t match the key it was locked with.</span>' : ''));
      }
      track('event: calculator unlocked a message');
    } catch (err) {
      show('unlock-out', '');
      show('unlock-error', esc(err.message), 'error');
    }
  }

  // ---- the keypad calculator
  const nc = { ans: null, history: [], caret: null, run: 0 };
  const expr = $('nc-expr');

  // Insert text where the cursor was. Tapping a key doesn't focus the box, so phones don't pop up
  // their own keyboard over the keypad.
  function insert(text) {
    const at = nc.caret === null ? expr.value.length : nc.caret;
    expr.value = expr.value.slice(0, at) + text + expr.value.slice(at);
    nc.caret = at + text.length;
  }
  const rememberCaret = () => { nc.caret = expr.selectionStart; };
  expr.addEventListener('keyup', rememberCaret);
  expr.addEventListener('click', rememberCaret);
  expr.addEventListener('input', () => { rememberCaret(); $('nc-answer').classList.add('stale'); });

  async function calculate() {
    const src = expr.value.trim();
    if (!src) return;
    const run = ++nc.run;
    $('nc-answer').classList.remove('stale', 'error');
    $('nc-notes').textContent = '';
    const slow = setTimeout(() => { if (run === nc.run) $('nc-answer').textContent = 'Working…'; }, 150);
    try {
      const r = await evaluateExpr(src, {
        ans: nc.ans,
        progress: async (d) => { await pause(); if (run === nc.run) $('nc-answer').textContent = `Working… tried divisors up to ${d.toLocaleString('en-US')}`; },
      });
      if (run !== nc.run) return;
      const shown = r.value !== undefined ? r.value.toString() : r.text;
      $('nc-answer').innerHTML = r.value !== undefined
        ? `= ${esc(shown)}${shown.replace('-', '').length > 12 ? ` <span class="note">(${digits(r.value < 0n ? -r.value : r.value)})</span>` : ''}`
        : esc(shown);
      $('nc-notes').textContent = r.notes.join(' ');
      if (r.value !== undefined) nc.ans = r.value;
      nc.history.unshift({ src, shown, value: r.value });
      nc.history = nc.history.slice(0, 12);
      renderHistory();
      track('event: number calculator used');
    } catch (err) {
      if (run !== nc.run) return;
      if (!(err instanceof CalcError)) throw err;
      $('nc-answer').textContent = err.message;
      $('nc-answer').classList.add('error');
    } finally {
      clearTimeout(slow);
    }
  }

  function renderHistory() {
    $('nc-history').innerHTML = nc.history.map((h, i) =>
      `<li><button data-h="${i}" title="Use this answer">${esc(h.src)} <span class="note">=</span> <b>${esc(h.shown.length > 60 ? h.shown.slice(0, 57) + '…' : h.shown)}</b></button></li>`).join('');
  }
  $('nc-history').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-h]');
    if (!b) return;
    const h = nc.history[Number(b.dataset.h)];
    // A number answer is pasted in where the cursor is; an answer in words brings back its calculation.
    if (h.value !== undefined) insert(h.value.toString());
    else { expr.value = h.src; nc.caret = h.src.length; }
  });

  document.querySelectorAll('#numcalc button').forEach((b) => {
    b.addEventListener('mousedown', (e) => e.preventDefault());  // keep the cursor where it was
    b.addEventListener('click', () => {
      if (b.dataset.ins) insert(b.dataset.ins);
      else if (b.dataset.key === 'clear') { expr.value = ''; nc.caret = 0; $('nc-answer').textContent = ''; $('nc-notes').textContent = ''; }
      else if (b.dataset.key === 'back') {
        const at = nc.caret === null ? expr.value.length : nc.caret;
        const before = expr.value.slice(0, at).replace(/(\s*(mod|ans|gcd\(|lcm\(|inv\(|φ\(|prime\?\(|factor\()\s*|\s*[^\s]\s*)$/, '');
        expr.value = before + expr.value.slice(at);
        nc.caret = before.length;
      } else if (b.dataset.key === 'equals') calculate();
    });
  });
  expr.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); calculate(); } });

  // ---- wiring
  $('make-keys').addEventListener('click', makeFromFields);
  $('random-keys').addEventListener('click', randomKeys);
  $('lock-go').addEventListener('click', lockMessage);
  $('unlock-go').addEventListener('click', unlockMessage);
  document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    const field = $(b.dataset.copy);
    try { await navigator.clipboard.writeText(field.value); } catch (e) { field.select(); document.execCommand('copy'); }
    const old = b.textContent;
    b.textContent = 'Copied';
    setTimeout(() => { b.textContent = old; }, 1200);
  }));
  document.querySelectorAll('textarea').forEach(fit);
  makeFromFields();
})(typeof self !== 'undefined' ? self : this);
