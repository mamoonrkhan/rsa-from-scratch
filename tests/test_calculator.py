"""Checks the web calculator's JavaScript (docs/calculator.js) against the Python library.

Runs it under Node, so these tests are skipped if Node isn't installed.
Run with:  python3 -m unittest discover tests
"""

import json
import math
import random
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from toyrsa import decrypt_int, encrypt_int, generate_keypair, is_probable_prime, make_keypair  # noqa: E402
from toyrsa.rsa import text_to_int  # noqa: E402

NODE = shutil.which("node")
rng = random.Random(7)


def js(requests):
    proc = subprocess.run([NODE, str(ROOT / "tests" / "calc_bridge.js")], input=json.dumps(requests),
                          capture_output=True, text=True, timeout=120, check=True)
    return json.loads(proc.stdout)


@unittest.skipUnless(NODE, "Node.js is not installed")
class CalculatorMatchesPython(unittest.TestCase):
    def test_primality(self):
        numbers = list(range(0, 3000)) + [561, 1105, 1729, 41041, 825265, 321197185, 5394826801,
                                          2**61 - 1, 2**89 - 1, 2**127 - 1, 2**127 + 1, (2**61 - 1) * (2**89 - 1)]
        numbers += [rng.getrandbits(rng.choice([40, 80, 200, 512])) | 1 for _ in range(300)]
        got = js([{"op": "is_prime", "n": str(n)} for n in numbers])
        for n, answer in zip(numbers, got):
            self.assertEqual(answer, is_probable_prime(n), n)

    def test_arithmetic(self):
        reqs, want = [], []
        for _ in range(300):
            b, e, m = rng.getrandbits(300), rng.getrandbits(300), rng.getrandbits(300) | 1
            reqs.append({"op": "mod_pow", "b": str(b), "e": str(e), "m": str(m)}); want.append(str(pow(b, e, m)))
            a, c = rng.getrandbits(200), rng.getrandbits(200)
            reqs.append({"op": "gcd", "a": str(a), "b": str(c)}); want.append(str(math.gcd(a, c)))
            if math.gcd(a, m) == 1:
                reqs.append({"op": "mod_inverse", "a": str(a), "m": str(m)}); want.append(str(pow(a, -1, m)))
        self.assertEqual(js(reqs), want)

    def test_same_keys(self):
        cases = [(61, 53, 17), (5, 11, 3)]
        for _ in range(5):
            pub, priv = generate_keypair(512)
            cases.append((priv.p, priv.q, pub.e))
        got = js([{"op": "keys", "p": str(p), "q": str(q), "e": str(e)} for p, q, e in cases])
        for (p, q, e), answer in zip(cases, got):
            _, priv = make_keypair(p, q, e)
            self.assertEqual(answer, {"n": str(priv.n), "d": str(priv.d)})

    def test_messages_cross_over(self):
        # A short message is a single block, which is exactly what the Python library sends,
        # so each side must be able to read what the other locked.
        pub, priv = generate_keypair(1024)
        message = "meet at noon ✓"
        python_locked = encrypt_int(text_to_int(message), pub)
        [js_locked, js_unlocked] = js([
            {"op": "lock_text", "text": message, "n": str(pub.n), "e": str(pub.e)},
            {"op": "unlock_text", "blocks": [str(python_locked)], "n": str(priv.n), "d": str(priv.d)},
        ])
        self.assertEqual(js_unlocked, message)
        self.assertEqual(js_locked, [str(python_locked)])
        self.assertEqual(decrypt_int(int(js_locked[0]), priv), text_to_int(message))

    def test_long_and_unusual_text_round_trips(self):
        pub, priv = make_keypair(61, 53, 17)  # 1 byte per block
        big_pub, big_priv = generate_keypair(256)
        texts = ["HI", "héllo wörld", "emoji 🙂 and ✓", "x" * 500]
        reqs = []
        for t in texts:
            for k_pub, k_priv in [(pub, priv), (big_pub, big_priv)]:
                reqs.append({"op": "lock_text", "text": t, "n": str(k_pub.n), "e": str(k_pub.e)})
        locked = js(reqs)
        back = js([{"op": "unlock_text", "blocks": blocks, "n": str(k.n), "d": str(k.d)}
                   for blocks, k in zip(locked, [priv, big_priv] * len(texts))])
        self.assertEqual(back, [t for t in texts for _ in range(2)])

    def test_keypad_calculator(self):
        def phi(n):
            result, m, d = n, n, 2
            while d * d <= m:
                if m % d == 0:
                    while m % d == 0:
                        m //= d
                    result -= result // d
                d += 1
            if m > 1:
                result -= result // m
            return result

        cases = {
            "2 + 3 × 4": 14, "(2 + 3) × 4": 20, "-2 ^ 2": -4, "2 ^ 3 ^ 2": 512, "17 ÷ 5": 3, "-7 mod 5": 3,
            "65 ^ 17 mod 3233": 2790, "2790 ^ 2753 mod 3233": 65, "3 ^ -1 mod 7": 5, "gcd(3120, 17)": 1,
            "gcd(12, 18, 24)": 6, "lcm(4, 6)": 12, "inv(17, 3120)": 2753, "φ(3233)": 3120, "ans × 2": 200,
        }
        reqs = [{"op": "eval", "expr": e, "ans": "100"} for e in cases]
        for _ in range(150):  # random calculations, checked against Python's own arithmetic
            a, b, m = rng.getrandbits(rng.choice([8, 64, 512])), rng.getrandbits(rng.choice([8, 64, 512])), rng.getrandbits(256) | 1
            cases[f"{a} ^ {b} mod {m}"] = pow(a, b, m)
            cases[f"({a} + {b}) × {m} − {a}"] = (a + b) * m - a
            cases[f"gcd({a}, {b})"] = math.gcd(a, b)
            if math.gcd(a, m) == 1:
                cases[f"inv({a}, {m})"] = pow(a, -1, m)
            small = rng.randrange(2, 100000)
            cases[f"φ({small})"] = phi(small)
            reqs = [{"op": "eval", "expr": e, "ans": "100"} for e in cases]
        got = js(reqs)
        for (expr, want), answer in zip(cases.items(), got):
            self.assertEqual(answer.get("value"), str(want), expr)
        words = js([{"op": "eval", "expr": e} for e in ["factor(3233)", "factor(360)", "prime?(561)", "prime?(2147483647)"]])
        self.assertEqual([w["text"] for w in words],
                         ["3233 = 53 × 61", "360 = 2^3 × 3^2 × 5", "561 is not prime: it divides by 3.", "2147483647 is prime."])
        errors = js([{"op": "eval", "expr": e} for e in ["5 ÷ 0", "2 +", "inv(4, 6)", "2 ^ 10000000", "foo(3)", "ans + 1"]])
        self.assertTrue(all("error" in e for e in errors), errors)

    def test_bad_input_is_explained(self):
        got = js([{"op": "keys", "p": "60", "q": "53", "e": "17"},
                  {"op": "keys", "p": "61", "q": "53", "e": "3"},
                  {"op": "lock_text", "text": "hi", "n": "143", "e": "7"}])
        self.assertIn("isn't prime", got[0]["error"])
        self.assertIn("Try e = 7", got[1]["error"])
        self.assertIn("too small", got[2]["error"])


if __name__ == "__main__":
    unittest.main()
