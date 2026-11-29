# rsa-from-scratch

RSA encryption built from the ground up, using nothing but the number theory from an
intro discrete math course, plus a calculator for making your own keys and locking real messages.

**[Learn it: RSA by hand →](https://mamoonrkhan.github.io/rsa-from-scratch/)** ·
**[Try it: RSA calculator →](https://mamoonrkhan.github.io/rsa-from-scratch/calculator.html)**

[![RSA by hand worksheet](docs/screenshot.png)](https://mamoonrkhan.github.io/rsa-from-scratch/)

## The short version (no math needed)

When you buy something online, your card number travels across the internet through computers you don't
control, and any of them could read it. So how does your browser send a secret to a website it has never
talked to before, without the two of you agreeing on a password first?

The answer is a method called **RSA**. Think of a padlock:

- The website hands out open padlocks to anyone who asks. That's its **public key**.
- You put your secret in a box and snap one of those padlocks shut. Now nobody can open the box, not even you.
- Only the website has the key that opens it. That's its **private key**.

In RSA, the padlock and the key are numbers, and snapping the lock shut is a bit of arithmetic. It's easy to
do and extremely hard to undo without the key. That's because the private key comes from two huge prime
numbers, while the public key only shows what you get when you multiply them together. Multiplying is
instant. Going backwards, from the product to the two primes, is a problem nobody knows how to solve in any
reasonable time for numbers that big, even with every computer in the world working on it.

What's in the project:
- RSA written from scratch in Python, without any encryption libraries, so every step of the math is visible
- a [web page](https://mamoonrkhan.github.io/rsa-from-scratch/) that walks through it with tiny numbers:
  an animated padlock story, a clock that explains "mod", and a story about passing a note in class while
  someone snoops
- an [RSA calculator](https://mamoonrkhan.github.io/rsa-from-scratch/calculator.html) where you make your own
  keys (from tiny to real 2048-bit ones), lock a message with someone's public key, unlock it with your private
  key, and try each piece of the math on its own
- examples of breaking RSA when it's set up carelessly
- tests that check all of it

If you only have five minutes, open the page and click through the note-passing story. Then make a key pair in
the calculator and lock a message to yourself. The rest of this
README is the technical version.

### Words you'll see below

- **prime**: a whole number that only divides evenly by 1 and itself, like 2, 3, 5, 7, 11
- **mod**: the remainder after dividing. 17 mod 12 = 5, the same way 17:00 is 5 o'clock
- **encrypt** / **decrypt**: lock / unlock a message
- **public key** / **private key**: the padlock anyone can use / the key only the owner has
- **factoring**: splitting a number into the primes that multiply to make it (55 = 5 × 11)
- **padding**: random extra data real systems mix into a message before locking it, so the same message
  never locks the same way twice

## Why I made this

In discrete math, topics like modular arithmetic, Euclid's algorithm and Euler's theorem
can feel like puzzles for their own sake. RSA is the clearest example I know of where
they turn out to matter: every time you load a website over HTTPS, your browser relies
on exactly these facts. So I implemented the whole thing myself, without using any
crypto libraries, to see each piece of the math doing its job.

## How RSA works, in one paragraph

Pick two big primes *p* and *q* and multiply them to get *n*. Publish *n* along with a
number *e*. Anyone can encrypt a message *m* by computing *m^e mod n*. To decrypt, you
need a matching number *d*, and working out *d* requires knowing *p* and *q*. Getting
*p* and *q* back from *n* means factoring it, and for a 600-digit *n* nobody knows how
to do that in any reasonable amount of time. So the person who picked the primes can
decrypt, and nobody else can.

## The discrete math, and where it shows up

| Topic from class | What it's used for in RSA | Code |
|---|---|---|
| Modular arithmetic | All of RSA is arithmetic "mod n", like a clock with n hours | everywhere |
| GCD and Euclid's algorithm | Checking that *e* is a valid choice: gcd(*e*, φ(*n*)) must be 1 | `gcd` in [numbers.py](toyrsa/numbers.py) |
| Bézout's identity, extended Euclid | Computing the private key *d*, the inverse of *e* mod φ(*n*) | `extended_gcd`, `mod_inverse` |
| Binary representation | Computing *m^e mod n* in about 2,000 steps instead of 2^2048 | `mod_pow` (square-and-multiply) |
| Primes, Fermat's little theorem | Testing whether a 300-digit number is prime, without factoring it | `is_probable_prime` (Miller-Rabin) |
| Prime number theorem | Why random guessing finds big primes quickly (about 1 in 710 numbers near 2^1024 is prime) | `random_prime` |
| Euler's totient and Euler's theorem | The proof that decrypting gives you back the original message | `make_keypair`, and the walkthrough |
| Chinese Remainder Theorem | Decrypting about 3× faster; also one of the attacks | `decrypt_int_crt` in [rsa.py](toyrsa/rsa.py) |
| Growth of functions | Why factoring is hopeless at real key sizes | [attacks.py](toyrsa/attacks.py) |

## Running it

Just Python 3.10 or newer. There are no dependencies.

```sh
python3 examples/walkthrough.py   # the textbook example (p = 61, q = 53), every step printed
python3 examples/attacks.py       # breaking RSA when it's used badly
python3 examples/crt_speedup.py   # how much the Chinese Remainder Theorem helps
python3 -m unittest discover tests
```

Or use it from Python:

```python
from toyrsa import generate_keypair, encrypt_text, decrypt_text, sign, verify

public, private = generate_keypair(2048)
c = encrypt_text("meet at noon", public)
decrypt_text(c, private)                         # 'meet at noon'

s = sign("I owe you $5", private)
verify("I owe you $5", s, public)                # True
verify("I owe you $500", s, public)              # False
```

## Things I found

**Factoring really is hopeless.** Trial division (try dividing by 3, 5, 7, ... up to
√n) gets about 4 times slower for every 4 bits added to the key:

| key size | time to factor |
|---:|---:|
| 32 bits | 0.001 s |
| 40 bits | 0.02 s |
| 48 bits | 0.29 s |
| 52 bits | 1.3 s |

A real key is 2048 bits. At that rate it would need about 2^1024 (roughly 10^308)
divisions. There are smarter factoring algorithms, but none come close to fast enough.

**The Chinese Remainder Theorem makes decryption about 3× faster.** Instead of one big
calculation mod *n*, you do two half-size ones mod *p* and mod *q* and combine them.
That's why real RSA implementations store *p* and *q* in the private key.

| key size | normal | with CRT |
|---:|---:|---:|
| 1024 bits | 7.2 ms | 2.9 ms |
| 2048 bits | 49.6 ms | 18.9 ms |

**"Textbook" RSA breaks in surprising ways.** [examples/attacks.py](examples/attacks.py)
shows four:

1. **Small keys**: factor *n* and rebuild the private key.
2. **Two keys sharing a prime**: gcd(*n1*, *n2*) gives the shared prime in microseconds,
   breaking both keys. In 2012, researchers did this to tens of thousands of real keys
   on the internet, which had been generated with bad random numbers.
3. **A small *e* with a short message**: if *m^3 < n*, then *c* is just *m^3*, and a
   cube root gets the message back.
4. **The same message sent to three people**: the Chinese Remainder Theorem combines
   the three ciphertexts so that attack 3 works again.

The page also shows a fifth problem: encrypting letter by letter means the same letter
always gives the same ciphertext. Real RSA prevents all of these by adding random
padding to every message before encrypting.

## The calculator

[calculator.html](docs/calculator.html) runs entirely in the browser, using JavaScript's `BigInt` for exact
arithmetic on numbers of any size. It has:

- **A keypad calculator** for whole numbers of any size: `+ − × ÷`, brackets, `^`, `mod`, `gcd`, `lcm`,
  `inv` (modular inverse), `φ`, `prime?` and `factor`, plus `ans` and a history. `a ^ b mod n` is worked out by
  repeated squaring, so `65 ^ 17 mod 3233` (= 2790) is instant even with 600-digit numbers, and anything that
  would produce an absurdly long number asks you to add `mod n` instead.

1. **Make a key pair** from primes you type in, or from random primes of a chosen size. Random primes are found
   the same way the Python code does it: guess odd numbers and test them with Miller-Rabin. A 2048-bit key takes
   well under a second.
2. **Lock a message** with a public key. Text is turned into numbers using its UTF-8 bytes; if the message is
   too long for one number below *n*, it's split into several.
3. **Unlock** with the private key.

For a short message, the calculator produces exactly what the Python library does, and
[tests/test_calculator.py](tests/test_calculator.py) checks that: it runs the calculator's math under Node and
compares primality answers, arithmetic and keys against the Python code, and has each side unlock what the
other locked.

## How I tested it

Each hand-written function is checked against Python's built-in version (`math.gcd`,
`pow`) on thousands of random inputs. The primality test is checked against a sieve for
every number up to 20,000, plus Carmichael numbers, which fool simpler tests. RSA itself
is tested by encrypting and decrypting every possible message for a small key, and
random messages for 512 to 2048-bit keys. The calculator's JavaScript is checked against all of this (Node
needs to be installed for those tests; they're skipped otherwise).

## Please don't use this for real security

This is textbook RSA for learning. It has no padding and isn't protected against timing
attacks. For anything real, use a vetted library like
[`cryptography`](https://cryptography.io/).

MIT license.
