// Walk, flight and fade timing for villagers. Pure: the caller passes `now`.
import { flightArc, flightPoint } from "./flight-model.mjs";

export const WALK_MS = 1200;
export const FADE_MS = 1500;
/** A flight to (or back from) a neighbour village takes this long on the 2D map. */
export const FLY_MS = 2600;
/** Cruise height of those flights on the 2D map, in pixels at 1x zoom. */
export const FLY_LIFT = 64;
export const STATUS_ALPHA = Object.freeze({ working: 1, waiting: 1, idle: 0.6, done: 0.3 });

function clamp01(t) {
  return Math.min(1, Math.max(0, t));
}

export function easeInOutCubic(t) {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

function alphaTarget(status) {
  return Object.hasOwn(STATUS_ALPHA, status) ? STATUS_ALPHA[status] : STATUS_ALPHA.idle;
}

export function createMotion() {
  const actors = new Map();

  function startMove(actor, to, space, t0, reduced) {
    const flight = actor.space !== space;
    actor.to = { col: to.col, row: to.row };
    actor.space = space;
    actor.t0 = t0;
    actor.arc =
      flight && !reduced
        ? flightArc(
            { x: actor.from.col, z: actor.from.row },
            { x: actor.to.col, z: actor.to.row },
            { peak: FLY_LIFT, bend: 0.18 },
          )
        : null;
    actor.dur = reduced ? 0 : flight ? FLY_MS : WALK_MS;
  }

  /** Start a move that waited for a flight to land, from the moment it touched down. */
  function advance(actor, now) {
    if (!actor.next || now < actor.t0 + actor.dur) return;
    const next = actor.next;
    actor.next = null;
    actor.from = { col: actor.to.col, row: actor.to.row };
    startMove(actor, next, next.space, actor.t0 + actor.dur, false);
  }

  function alphaOf(actor, now, reduced) {
    const target = alphaTarget(actor.status);
    if (reduced) return target;
    const t = clamp01((now - actor.fadeT0) / FADE_MS);
    return actor.fadeFrom + (target - actor.fadeFrom) * easeInOutCubic(t);
  }

  function cellOf(actor, now) {
    const t = actor.dur > 0 ? clamp01((now - actor.t0) / actor.dur) : 1;
    if (actor.arc && t < 1) {
      // Flying to or from a neighbour village: along the bowed arc, high over the border.
      const f = flightPoint(actor.arc, t);
      return {
        col: f.x,
        row: f.z,
        walking: false,
        flying: true,
        lift: f.y,
        to: { col: actor.to.col, row: actor.to.row },
        progress: t,
      };
    }
    const e = easeInOutCubic(t);
    return {
      col: actor.from.col + (actor.to.col - actor.from.col) * e,
      row: actor.from.row + (actor.to.row - actor.from.row) * e,
      walking: t < 1,
      flying: false,
      lift: 0,
      // Where the walk ends and how far through it we are (linear 0..1). The 3D village plans its
      // own pace from these: strolls for short trips, jet hops over the roofs for long ones.
      to: { col: actor.to.col, row: actor.to.row },
      progress: t,
    };
  }

  return {
    update(targets, statusById, now, reduced = false) {
      const seen = new Set();
      for (const target of targets) {
        seen.add(target.id);
        const status = statusById.get(target.id) ?? "idle";
        let actor = actors.get(target.id);
        // `space` names the village a target is in when that is not the robot's own: a change of
        // space is a flight between villages rather than a walk.
        const space = typeof target.space === "string" ? target.space : "";
        if (!actor) {
          const here = { col: target.col, row: target.row };
          actor = {
            from: here,
            to: here,
            t0: now,
            dur: 0,
            arc: null,
            next: null,
            space,
            status,
            fadeFrom: alphaTarget(status),
            fadeT0: now,
          };
          actors.set(target.id, actor);
          continue;
        }
        advance(actor, now);
        if (actor.to.col !== target.col || actor.to.row !== target.row || actor.space !== space) {
          const here = cellOf(actor, now);
          if (actor.arc && here.progress < 1 && !reduced) {
            // Already in the air: land first, then set off again.
            actor.next = { col: target.col, row: target.row, space };
          } else {
            actor.next = null;
            actor.from = { col: here.col, row: here.row };
            startMove(actor, target, space, now, reduced);
          }
        } else {
          actor.next = null;
        }
        if (actor.status !== status) {
          actor.fadeFrom = alphaOf(actor, now, reduced);
          actor.status = status;
          actor.fadeT0 = now;
        }
      }
      for (const id of [...actors.keys()]) {
        if (!seen.has(id)) actors.delete(id);
      }
    },

    frame(id, now, reduced = false) {
      const actor = actors.get(id);
      if (!actor) return null;
      advance(actor, now);
      return { ...cellOf(actor, now), alpha: alphaOf(actor, now, reduced) };
    },

    busy(now) {
      for (const actor of actors.values()) {
        if (actor.next) return true;
        if (actor.dur > 0 && now - actor.t0 < actor.dur) return true;
        if (now - actor.fadeT0 < FADE_MS && actor.fadeFrom !== alphaTarget(actor.status))
          return true;
      }
      return false;
    },
  };
}
