"""Pure geometry helpers for the Prime unit builder.

Nothing in this module imports bpy, so it runs (and is unit tested) in plain
Python. Vectors are plain ``(x, y, z)`` tuples.

Blender axes: +Z is up and the unit faces -Y (Blender's "Front" view).
"""

from __future__ import annotations

import bisect
import math
from dataclasses import dataclass
from typing import Callable, Sequence

Vec = tuple[float, float, float]
TAU = math.tau
HALF_PI = math.pi / 2


# --- vectors -----------------------------------------------------------------


def add(a: Vec, b: Vec) -> Vec:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def sub(a: Vec, b: Vec) -> Vec:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def mul(a: Vec, s: float) -> Vec:
    return (a[0] * s, a[1] * s, a[2] * s)


def dot(a: Vec, b: Vec) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a: Vec, b: Vec) -> Vec:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def length(a: Vec) -> float:
    return math.sqrt(dot(a, a))


def normalize(a: Vec) -> Vec:
    n = length(a)
    if n < 1e-12:
        raise ValueError("cannot normalize a zero-length vector")
    return mul(a, 1.0 / n)


def mix(a: Vec, b: Vec, t: float) -> Vec:
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)


# --- scalars -----------------------------------------------------------------


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def clamp(x: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if x < lo else hi if x > hi else x


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    """Hermite step: 0 at or below edge0, 1 at or above edge1 (edges may be reversed)."""
    if edge0 == edge1:
        return 0.0 if x < edge0 else 1.0
    t = clamp((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def band(x: float, lo: float, hi: float, soft: float) -> float:
    """About 1 inside [lo, hi], easing to 0 over ``soft`` beyond each end."""
    return smoothstep(lo - soft, lo + soft, x) * (1.0 - smoothstep(hi - soft, hi + soft, x))


def monotone_curve(points: Sequence[tuple[float, float]]) -> Callable[[float], float]:
    """Smooth curve through ``(x, y)`` points that never overshoots them.

    Fritsch-Carlson monotone cubic Hermite interpolation. ``x`` must strictly
    increase. Outside the first and last point the curve stays flat.
    """
    if len(points) < 2:
        raise ValueError("a curve needs at least two points")
    xs = [float(p[0]) for p in points]
    ys = [float(p[1]) for p in points]
    if any(xs[i + 1] <= xs[i] for i in range(len(xs) - 1)):
        raise ValueError("curve x values must strictly increase")
    h = [xs[i + 1] - xs[i] for i in range(len(xs) - 1)]
    delta = [(ys[i + 1] - ys[i]) / h[i] for i in range(len(h))]
    m = [0.0] * len(xs)
    m[0], m[-1] = delta[0], delta[-1]
    for i in range(1, len(xs) - 1):
        if delta[i - 1] * delta[i] <= 0.0:
            m[i] = 0.0
        else:
            w1 = 2.0 * h[i] + h[i - 1]
            w2 = h[i] + 2.0 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i])

    def curve(x: float) -> float:
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]
        i = min(bisect.bisect_right(xs, x) - 1, len(h) - 1)
        t = (x - xs[i]) / h[i]
        t2, t3 = t * t, t * t * t
        return (
            (2 * t3 - 3 * t2 + 1) * ys[i]
            + (t3 - 2 * t2 + t) * h[i] * m[i]
            + (-2 * t3 + 3 * t2) * ys[i + 1]
            + (t3 - t2) * h[i] * m[i + 1]
        )

    return curve


# --- the skull frame -----------------------------------------------------------


def xpolar_dir(theta: float, psi: float) -> Vec:
    """Unit direction in spherical coordinates whose pole is the +X axis.

    ``theta`` runs from the right side of the head (0, the +X pole) to the
    midline (pi/2, where x = 0). ``psi`` turns around the X axis: 0 faces the
    front (-Y), pi/2 the top (+Z), pi the back (+Y) and -pi/2 straight down.
    Panels drawn as rectangles in (theta, psi) follow the head's curvature, and
    every panel that reaches theta = pi/2 meets its mirror image exactly.
    """
    s = math.sin(theta)
    return (math.cos(theta), -s * math.cos(psi), s * math.sin(psi))


@dataclass(frozen=True)
class Ellipsoid:
    """An asymmetric superellipsoid: separate half-axes for front/back and top/bottom.

    ``exponent`` above 2 squares the shape off; 2 is an ordinary ellipsoid.
    """

    center: Vec
    side: float
    front: float
    back: float
    top: float
    bottom: float
    exponent: float = 2.5

    def radius(self, d: Vec) -> float:
        """Distance from the centre to the surface along the unit direction ``d``."""
        p = self.exponent
        ay = self.front if d[1] < 0.0 else self.back
        az = self.top if d[2] > 0.0 else self.bottom
        s = (abs(d[0]) / self.side) ** p + (abs(d[1]) / ay) ** p + (abs(d[2]) / az) ** p
        return s ** (-1.0 / p)

    def point(self, d: Vec, offset: float = 0.0) -> Vec:
        """Surface point along ``d``, pushed ``offset`` metres further out."""
        return add(self.center, mul(d, self.radius(d) + offset))


# --- curves and sweeps -----------------------------------------------------------


def bezier(p0: Vec, p1: Vec, p2: Vec, p3: Vec, t: float) -> Vec:
    u = 1.0 - t
    a, b, c, d = u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t
    return (
        a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
        a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
        a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2],
    )


def resample(points: Sequence[Vec], count: int) -> list[Vec]:
    """``count`` points spaced evenly by arc length along a polyline."""
    if count < 2 or len(points) < 2:
        raise ValueError("resample needs at least two points in and out")
    cum = [0.0]
    for a, b in zip(points, points[1:]):
        cum.append(cum[-1] + length(sub(b, a)))
    total = cum[-1]
    if total <= 0.0:
        raise ValueError("polyline has no length")
    out = []
    for k in range(count):
        s = total * k / (count - 1)
        i = min(bisect.bisect_right(cum, s) - 1, len(points) - 2)
        seg = cum[i + 1] - cum[i]
        t = 0.0 if seg <= 0.0 else (s - cum[i]) / seg
        out.append(mix(points[i], points[i + 1], t))
    return out


def bezier_path(ctrl: Sequence[Vec], count: int) -> list[Vec]:
    """A cubic Bezier sampled at ``count`` points evenly spaced by arc length."""
    if len(ctrl) != 4:
        raise ValueError("bezier_path takes exactly four control points")
    dense = [bezier(*ctrl, i / 127) for i in range(128)]
    return resample(dense, count)


def path_length(points: Sequence[Vec]) -> float:
    return sum(length(sub(b, a)) for a, b in zip(points, points[1:]))


def rotation_minimizing_frames(points: Sequence[Vec], up: Vec) -> list[tuple[Vec, Vec, Vec]]:
    """(tangent, normal, binormal) at each point, twisting as little as possible.

    Double-reflection method (Wang et al. 2008). ``up`` sets the first normal;
    it must not be parallel to the first tangent.
    """
    n = len(points)
    if n < 2:
        raise ValueError("frames need at least two points")
    tangents = []
    for i in range(n):
        a = points[max(i - 1, 0)]
        b = points[min(i + 1, n - 1)]
        tangents.append(normalize(sub(b, a)))
    t0 = tangents[0]
    r = sub(up, mul(t0, dot(up, t0)))
    if length(r) < 1e-9:
        raise ValueError("up vector is parallel to the path start")
    r = normalize(r)
    frames = [(t0, r, cross(t0, r))]
    for i in range(n - 1):
        v1 = sub(points[i + 1], points[i])
        c1 = dot(v1, v1)
        ti, ri = frames[-1][0], frames[-1][1]
        if c1 < 1e-18:
            frames.append(frames[-1])
            continue
        r_l = sub(ri, mul(v1, 2.0 / c1 * dot(v1, ri)))
        t_l = sub(ti, mul(v1, 2.0 / c1 * dot(v1, ti)))
        t_next = tangents[i + 1]
        v2 = sub(t_next, t_l)
        c2 = dot(v2, v2)
        r_next = r_l if c2 < 1e-18 else sub(r_l, mul(v2, 2.0 / c2 * dot(v2, r_l)))
        r_next = normalize(sub(r_next, mul(t_next, dot(r_next, t_next))))
        frames.append((t_next, r_next, cross(t_next, r_next)))
    return frames


def ring(center: Vec, u: Vec, v: Vec, radius_u: float, radius_v: float, segments: int,
         start: float = 0.0, end: float = TAU, closed: bool = True) -> list[Vec]:
    """Points on an ellipse in the plane spanned by unit vectors ``u`` and ``v``.

    A closed ring leaves out the duplicate end point; an open arc keeps both ends.
    """
    count = segments if closed else segments + 1
    pts = []
    for k in range(count):
        a = start + (end - start) * k / segments
        pts.append(add(center, add(mul(u, radius_u * math.cos(a)), mul(v, radius_v * math.sin(a)))))
    return pts


def frame_to_world(origin: Vec, axes: tuple[Vec, Vec, Vec], local: Vec) -> Vec:
    """Map a point from a local (x, y, z) frame given by three unit axes into world space."""
    ax, ay, az = axes
    return add(origin, add(add(mul(ax, local[0]), mul(ay, local[1])), mul(az, local[2])))


# --- lofts: the body frame ----------------------------------------------------------------


def spow(t: float, p: float) -> float:
    """Signed power: ``sign(t) * |t| ** p``."""
    return math.copysign(abs(t) ** p, t)


@dataclass(frozen=True)
class Section:
    """One cross-section of a loft: a superellipse at axial position ``t``.

    ``a`` and ``b`` are the half-widths along the loft's ``u`` and ``v`` axes,
    ``(cu, cv)`` its centre, and ``n`` the exponent (2 is an ellipse; higher
    squares it off).
    """

    t: float
    cu: float
    cv: float
    a: float
    b: float
    n: float = 2.5


@dataclass(frozen=True)
class Frame:
    """Where a loft sits: ``origin`` plus three unit axes (``w`` runs along the loft)."""

    origin: Vec = (0.0, 0.0, 0.0)
    u: Vec = (1.0, 0.0, 0.0)
    v: Vec = (0.0, -1.0, 0.0)
    w: Vec = (0.0, 0.0, 1.0)

    def to_world(self, pu: float, pv: float, pw: float) -> Vec:
        return add(self.origin, add(add(mul(self.u, pu), mul(self.v, pv)), mul(self.w, pw)))


UPRIGHT = Frame()  # u = +X, v = front (-Y), w = up: torso and hanging limbs


class Loft:
    """A body volume: superellipse sections stacked along an axis, smoothly interpolated.

    ``phi`` turns around the axis: 0 faces ``+u``, pi/2 faces ``+v``. In the
    default upright frame that is +X at 0, the front (-Y) at pi/2, -X at pi and
    the back (+Y) at -pi/2, so a panel that reaches phi = +-pi/2 on a loft
    centred on x = 0 meets its X-mirror exactly. Plates are panels in
    (t, phi) pushed out along the section's normal, as on the skull frame.
    """

    def __init__(self, sections: Sequence[Section], frame: Frame = UPRIGHT):
        secs = sorted(sections, key=lambda s: s.t)
        if len(secs) < 2:
            raise ValueError("a loft needs at least two sections")
        self.frame = frame
        self.t0, self.t1 = secs[0].t, secs[-1].t
        self._curves = {
            key: monotone_curve([(s.t, getattr(s, key)) for s in secs]) for key in ("cu", "cv", "a", "b", "n")
        }

    def section(self, t: float) -> tuple[float, float, float, float, float]:
        c = self._curves
        return c["cu"](t), c["cv"](t), c["a"](t), c["b"](t), c["n"](t)

    def local(self, t: float, phi: float, offset: float = 0.0) -> tuple[float, float]:
        """(u, v) of the surface point, pushed ``offset`` along the section normal."""
        cu, cv, a, b, n = self.section(t)
        x, y = spow(math.cos(phi), 2.0 / n), spow(math.sin(phi), 2.0 / n)
        pu, pv = cu + a * x, cv + b * y
        if offset:
            nu, nv = spow(x, n - 1.0) / a, spow(y, n - 1.0) / b
            ln = math.hypot(nu, nv)
            pu += offset * nu / ln
            pv += offset * nv / ln
        return pu, pv

    def point(self, t: float, phi: float, offset: float = 0.0) -> Vec:
        pu, pv = self.local(t, phi, offset)
        return self.frame.to_world(pu, pv, t)

    def normal(self, t: float, phi: float) -> Vec:
        """Outward unit normal of the section curve (ignores the loft's taper)."""
        _, _, a, b, n = self.section(t)
        x, y = spow(math.cos(phi), 2.0 / n), spow(math.sin(phi), 2.0 / n)
        nu, nv = spow(x, n - 1.0) / a, spow(y, n - 1.0) / b
        ln = math.hypot(nu, nv)
        return normalize(add(mul(self.frame.u, nu / ln), mul(self.frame.v, nv / ln)))

    def phi_at_u(self, t: float, pu: float) -> float:
        """The phi in [0, pi/2] where the section reaches ``u = pu`` (clamped to the section)."""
        cu, _, a, _, n = self.section(t)
        x = clamp((pu - cu) / a, 0.0, 1.0)
        return math.acos(x ** (n / 2.0))

    def patch(self, nu: int, nv: int, fn: Callable[[float, float], tuple[float, float, float]]) -> list[list[Vec]]:
        """A panel grid: ``fn(s, r)`` for s, r in [0, 1] returns ``(t, phi, offset)``."""
        if nu < 2 or nv < 2:
            raise ValueError("a patch needs at least 2 x 2 points")
        return [[self.point(*fn(i / (nu - 1), j / (nv - 1))) for j in range(nv)] for i in range(nu)]

    def rows(self, t0: float, t1: float, nu: int, phi, nv: int, offset=0.0) -> list[list[Vec]]:
        """A panel grid: t from ``t0`` to ``t1``; ``phi`` is (lo, hi) or f(t) -> (lo, hi).

        ``offset`` is a number or f(t, phi).
        """

        def fn(s: float, r: float) -> tuple[float, float, float]:
            t = lerp(t0, t1, s)
            lo, hi = phi(t) if callable(phi) else phi
            ph = lerp(lo, hi, r)
            off = offset(t, ph) if callable(offset) else offset
            return t, ph, off

        return self.patch(nu, nv, fn)
