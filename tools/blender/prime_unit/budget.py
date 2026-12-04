"""How many triangles each object may keep in the web export. Pure Python (no bpy)."""

from __future__ import annotations


def allocate(counts: dict[str, int], budget: int, *, keep: int = 400, power: float = 0.75,
             floor: float = 0.08) -> dict[str, float]:
    """A decimation ratio per object so that the whole unit fits ``budget`` triangles.

    Objects of ``keep`` triangles or fewer stay whole. Every other object of ``n``
    triangles keeps ``k * n ** power`` of them (never more than it has, never
    less than ``floor`` of them), with ``k`` chosen so the total meets the
    budget. Because ``power`` is below 1, dense parts give up the most.
    """
    if budget <= 0:
        raise ValueError("budget must be positive")
    if sum(counts.values()) <= budget:
        return {name: 1.0 for name in counts}
    small = sum(n for n in counts.values() if n <= keep)
    big = [n for n in counts.values() if n > keep]
    room = max(budget - small, 0)

    def ratio(n: int, k: float) -> float:
        return max(min(1.0, k * n ** power / n), floor)

    def kept(k: float) -> float:
        return sum(ratio(n, k) * n for n in big)

    lo, hi = 0.0, max(n ** (1.0 - power) for n in big)  # at ``hi`` every object keeps everything
    for _ in range(64):
        mid = (lo + hi) / 2
        if kept(mid) > room:
            hi = mid
        else:
            lo = mid
    return {name: 1.0 if n <= keep else ratio(n, lo) for name, n in counts.items()}
