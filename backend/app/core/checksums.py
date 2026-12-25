"""Checksum algorithms used to tell real identifiers from random digits.

* **Verhoeff** validates Aadhaar numbers (12 digits, last digit is the check
  digit). The mock CRM uses it to *generate* valid-looking synthetic Aadhaar
  numbers and the DLP guard uses it to *detect* them. Without the checksum,
  every 12-digit order id or phone-with-country-code would be flagged.
* **Luhn** validates payment card numbers for the same reason.
"""

from __future__ import annotations

# Verhoeff multiplication (d), permutation (p) and inverse (inv) tables for the
# dihedral group D5. See https://en.wikipedia.org/wiki/Verhoeff_algorithm
_D = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 2, 3, 4, 0, 6, 7, 8, 9, 5),
    (2, 3, 4, 0, 1, 7, 8, 9, 5, 6),
    (3, 4, 0, 1, 2, 8, 9, 5, 6, 7),
    (4, 0, 1, 2, 3, 9, 5, 6, 7, 8),
    (5, 9, 8, 7, 6, 0, 4, 3, 2, 1),
    (6, 5, 9, 8, 7, 1, 0, 4, 3, 2),
    (7, 6, 5, 9, 8, 2, 1, 0, 4, 3),
    (8, 7, 6, 5, 9, 3, 2, 1, 0, 4),
    (9, 8, 7, 6, 5, 4, 3, 2, 1, 0),
)
_P = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 5, 7, 6, 2, 8, 3, 0, 9, 4),
    (5, 8, 0, 3, 7, 9, 6, 1, 4, 2),
    (8, 9, 1, 6, 0, 4, 3, 5, 2, 7),
    (9, 4, 5, 3, 1, 2, 6, 8, 7, 0),
    (4, 2, 8, 6, 5, 7, 3, 9, 0, 1),
    (2, 7, 9, 3, 8, 0, 6, 4, 1, 5),
    (7, 0, 4, 6, 9, 1, 3, 2, 5, 8),
)
_INV = (0, 4, 3, 2, 1, 5, 6, 7, 8, 9)


def _digits(number: str) -> list[int]:
    return [int(ch) for ch in number if ch.isdigit()]


def verhoeff_check_digit(number: str) -> int:
    """Return the Verhoeff check digit to append to ``number``."""
    c = 0
    for i, digit in enumerate(reversed(_digits(number))):
        c = _D[c][_P[(i + 1) % 8][digit]]
    return _INV[c]


def verhoeff_valid(number: str) -> bool:
    """True if ``number`` (separators ignored) passes the Verhoeff check."""
    digits = _digits(number)
    if not digits:
        return False
    c = 0
    for i, digit in enumerate(reversed(digits)):
        c = _D[c][_P[i % 8][digit]]
    return c == 0


def luhn_valid(number: str) -> bool:
    """True if ``number`` (separators ignored) passes the Luhn check."""
    digits = _digits(number)
    if len(digits) < 2:
        return False
    total = 0
    for i, digit in enumerate(reversed(digits)):
        if i % 2 == 1:
            digit *= 2
            if digit > 9:
                digit -= 9
        total += digit
    return total % 10 == 0
