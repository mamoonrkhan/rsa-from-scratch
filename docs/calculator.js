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

  const api = {
    mod, bitLength, gcd, extendedGcd, modInverse, modPow, isProbablePrime, randomPrime, makeKeys,
    bytesPerBlock, textToBlocks, blocksToText, lock, unlock, parseNumber, parseList,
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

  // ---- 4. number tools
  let factorRun = 0;
  async function tool(kind) {
    const run = ++factorRun;
    try {
      const a = () => parseNumber($('tool-a').value, 'a');
      const b = () => parseNumber($('tool-b').value, 'b');
      const m = () => { const x = parseNumber($('tool-n').value, 'n'); if (x < 1n) throw new Error('n has to be at least 1.'); return x; };
      let html;
      switch (kind) {
        case 'mod': {
          const A = a(), N = m(), r = mod(A, N);
          html = `${A} mod ${N} = <b>${r}</b><br><span class="note">${A} = ${(A - r) / N} × ${N} + ${r}: the remainder after dividing.</span>`;
          break;
        }
        case 'gcd': {
          const A = a(), B = b(), g = gcd(A, B);
          html = `gcd(${A}, ${B}) = <b>${g}</b><br><span class="note">${g === 1n ? 'They share no factor.' : `Both divide evenly by ${g}.`}</span>`;
          break;
        }
        case 'inverse': {
          const A = a(), N = m(), x = modInverse(A, N);
          html = `The inverse of ${A} mod ${N} is <b>${x}</b><br><span class="note">Check: ${A} × ${x} mod ${N} = ${mod(A * x, N)}. This is how RSA finds d from e.</span>`;
          break;
        }
        case 'pow': {
          const A = a(), B = b(), N = m();
          html = `${A}<sup>${B}</sup> mod ${N} = <b>${modPow(A, B, N)}</b><br><span class="note">Done by repeated squaring (${bitLength(B)} squarings), the same trick RSA uses to lock and unlock.</span>`;
          break;
        }
        case 'prime': {
          const A = a();
          if (A < 2n) { html = `${A} is not prime.`; break; }
          const f = smallestFactor(A);
          html = isProbablePrime(A)
            ? `<b>${A} is prime.</b>${A >= 3317044064679887385961981n ? '<br><span class="note">For numbers this big the test is probabilistic, but the chance it\'s wrong is far smaller than winning the lottery every day for a year.</span>' : ''}`
            : `<b>${A} is not prime.</b>${f ? ` It divides by ${f}.` : ' The test found that without finding a factor, which is why primality testing is so much faster than factoring.'}`;
          break;
        }
        case 'factor': {
          const A = a();
          if (A < 2n) throw new Error('Pick a number of at least 2 to factor.');
          show('tool-out', 'Trying divisors…');
          const LIMIT = 50000000n;
          let x = A, d = 2n;
          const found = [];
          const t0 = performance.now();
          while (d * d <= x) {
            if (x % d === 0n) { found.push(d); x /= d; continue; }
            d += d === 2n ? 1n : 2n;
            if (d > LIMIT) break;
            if (d % 200001n === 0n) {
              await pause();
              if (run !== factorRun) return;
              show('tool-out', `Trying divisors… up to ${d.toLocaleString('en-US')} so far`);
            }
          }
          const secs = ((performance.now() - t0) / 1000).toFixed(1);
          if (d > LIMIT && d * d <= x) {
            html = `Gave up after trying every divisor up to ${LIMIT.toLocaleString('en-US')} (${secs} s).`
              + (found.length ? ` Found so far: ${found.join(' × ')} × ${x}.` : '')
              + `<br><span class="note">That's the point of RSA: the remaining ${digits(x)} number might be two huge primes, and trying divisors one by one would take far too long.</span>`;
          } else {
            found.push(x);
            html = found.length === 1 ? `<b>${A} is prime</b>: nothing divides it (${secs} s).` : `${A} = <b>${found.join(' × ')}</b> <span class="note">(${secs} s)</span>`;
          }
          break;
        }
        default: return;
      }
      show('tool-out', html);
    } catch (err) {
      show('tool-out', esc(err.message), 'error');
    }
  }

  // ---- wiring
  $('make-keys').addEventListener('click', makeFromFields);
  $('random-keys').addEventListener('click', randomKeys);
  $('lock-go').addEventListener('click', lockMessage);
  $('unlock-go').addEventListener('click', unlockMessage);
  document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => tool(b.dataset.tool)));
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
