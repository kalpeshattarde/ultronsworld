// Cross-village flights: pure math shared by the 3D village (world units) and the 2D map (grid
// cells, with the height in pixels). A robot that goes to work in a neighbour village lifts off
// almost straight up, follows an arc that bows out to one side high over the border between the
// two villages, and comes down near-vertically onto the building it is visiting.

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => {
  const k = clamp01(x);
  return k * k * (3 - 2 * k);
};

/** Share of the time in the air spent climbing to cruise height (and again descending). */
export const FLIGHT_CLIMB = 0.28;
/** Share of the time in the air spent going straight up before moving off (and down at the end). */
export const FLIGHT_VERTICAL = 0.1;
/** The crouch before lift-off ends here (progress 0..1). */
export const FLIGHT_PREP = 0.08;
/** Touch-down starts here (progress 0..1). */
export const FLIGHT_LAND = 0.93;

/**
 * Plan a curved flight from `from` to `to` ({x, z}).
 * @param {{x:number,z:number}} from
 * @param {{x:number,z:number}} to
 * @param {{ peak?: number, bend?: number, side?: number }} [opts] `peak`: cruise height; `bend`:
 *   how far the path bows out at its middle, as a share of the distance; `side`: which way it bows
 *   (1 to the left of the direction of travel, -1 to the right). With the same side both ways,
 *   the trip out and the trip back trace a loop instead of the same line.
 * @returns {{ from:{x:number,z:number}, to:{x:number,z:number}, ctrl:{x:number,z:number}, dist:number, peak:number }}
 */
export function flightArc(from, to, { peak = 6, bend = 0.2, side = 1 } = {}) {
  const a = { x: Number(from?.x) || 0, z: Number(from?.z) || 0 };
  const b = { x: Number(to?.x) || 0, z: Number(to?.z) || 0 };
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const dist = Math.hypot(dx, dz);
  const nx = dist > 1e-9 ? -dz / dist : 0;
  const nz = dist > 1e-9 ? dx / dist : 0;
  // A quadratic curve passes half way to its control point: twice the bow puts the middle of the
  // path `bend * dist` off the straight line.
  const off = 2 * dist * (Number(bend) || 0) * (side < 0 ? -1 : 1);
  return {
    from: a,
    to: b,
    ctrl: { x: (a.x + b.x) / 2 + nx * off, z: (a.z + b.z) / 2 + nz * off },
    dist,
    peak: Math.max(0, Number(peak) || 0),
  };
}

/** Point on the flight's ground track at `e` (0..1). Its share of the way along the line is `e`. */
export function arcPoint(arc, e) {
  const k = clamp01(e);
  const m = 1 - k;
  return {
    x: m * m * arc.from.x + 2 * m * k * arc.ctrl.x + k * k * arc.to.x,
    z: m * m * arc.from.z + 2 * m * k * arc.ctrl.z + k * k * arc.to.z,
  };
}

/** Direction of travel along the ground track at `e` (not normalised). */
export function arcHeading(arc, e) {
  const k = clamp01(e);
  return {
    x: 2 * (1 - k) * (arc.ctrl.x - arc.from.x) + 2 * k * (arc.to.x - arc.ctrl.x),
    z: 2 * (1 - k) * (arc.ctrl.z - arc.from.z) + 2 * k * (arc.to.z - arc.ctrl.z),
  };
}

/**
 * Where a flight is at progress `u` (0..1 of its duration): ground position, height above the
 * ground, heading and the body cues the hop animation uses (crouch, thrust, forward lean).
 * Crouch, lift off nearly vertically, cruise along the arc, descend, then absorb the landing.
 * @returns {{x:number, z:number, y:number, dx:number, dz:number, phase:"crouch"|"air"|"land", crouch:number, thrust:number, lean:number}}
 */
export function flightPoint(arc, u) {
  const k = clamp01(u);
  if (k < FLIGHT_PREP) {
    const c = smooth(k / FLIGHT_PREP);
    const d = arcHeading(arc, 0);
    return {
      x: arc.from.x,
      z: arc.from.z,
      y: 0,
      dx: d.x,
      dz: d.z,
      phase: "crouch",
      crouch: c,
      thrust: 0.6 * c,
      lean: 0,
    };
  }
  if (k < FLIGHT_LAND) {
    const s = (k - FLIGHT_PREP) / (FLIGHT_LAND - FLIGHT_PREP);
    const y = arc.peak * Math.min(smooth(s / FLIGHT_CLIMB), smooth((1 - s) / FLIGHT_CLIMB));
    const e = smooth((s - FLIGHT_VERTICAL) / (1 - 2 * FLIGHT_VERTICAL));
    const p = arcPoint(arc, e);
    const d = arcHeading(arc, e);
    const cruise = Math.sin(Math.PI * clamp01((s - FLIGHT_VERTICAL) / (1 - 2 * FLIGHT_VERTICAL)));
    return {
      x: p.x,
      z: p.z,
      y,
      dx: d.x,
      dz: d.z,
      phase: "air",
      crouch: Math.max(0, 0.6 - s * 5) + Math.max(0, (s - 0.86) * 3),
      thrust: s < 0.18 ? 1 : s > 0.8 ? 0.85 : 0.6,
      lean: (arc.dist > 0.5 ? 0.5 : 0.1) * cruise,
    };
  }
  const l = (k - FLIGHT_LAND) / (1 - FLIGHT_LAND);
  const d = arcHeading(arc, 1);
  return {
    x: arc.to.x,
    z: arc.to.z,
    y: 0,
    dx: d.x,
    dz: d.z,
    phase: "land",
    crouch: 0.9 * (1 - smooth(l)),
    thrust: 0.4 * (1 - l),
    lean: 0,
  };
}
