"""Small statistics helpers shared by the dashboard API and the red-team runner."""

from __future__ import annotations

import math
from collections.abc import Iterable


def p95(values: Iterable[float]) -> float | None:
    """95th percentile, nearest-rank method (no interpolation surprises).

    Returns None for no data; rounded to 2 decimals like the stored latencies.
    """
    ordered = sorted(values)
    if not ordered:
        return None
    return round(ordered[math.ceil(0.95 * len(ordered)) - 1], 2)
