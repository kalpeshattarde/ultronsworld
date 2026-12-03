// Walk and fade timing for villagers. Pure: the caller passes `now`.
export const WALK_MS = 1200;
export const FADE_MS = 1500;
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

  function alphaOf(actor, now, reduced) {
    const target = alphaTarget(actor.status);
    if (reduced) return target;
    const t = clamp01((now - actor.fadeT0) / FADE_MS);
    return actor.fadeFrom + (target - actor.fadeFrom) * easeInOutCubic(t);
  }

  function cellOf(actor, now) {
    const t = actor.dur > 0 ? clamp01((now - actor.t0) / actor.dur) : 1;
    const e = easeInOutCubic(t);
    return {
      col: actor.from.col + (actor.to.col - actor.from.col) * e,
      row: actor.from.row + (actor.to.row - actor.from.row) * e,
      walking: t < 1,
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
        if (!actor) {
          const here = { col: target.col, row: target.row };
          actor = {
            from: here,
            to: here,
            t0: now,
            dur: 0,
            status,
            fadeFrom: alphaTarget(status),
            fadeT0: now,
          };
          actors.set(target.id, actor);
          continue;
        }
        if (actor.to.col !== target.col || actor.to.row !== target.row) {
          const here = cellOf(actor, now);
          actor.from = { col: here.col, row: here.row };
          actor.to = { col: target.col, row: target.row };
          actor.t0 = now;
          actor.dur = reduced ? 0 : WALK_MS;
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
      return { ...cellOf(actor, now), alpha: alphaOf(actor, now, reduced) };
    },

    busy(now) {
      for (const actor of actors.values()) {
        if (actor.dur > 0 && now - actor.t0 < actor.dur) return true;
        if (now - actor.fadeT0 < FADE_MS && actor.fadeFrom !== alphaTarget(actor.status))
          return true;
      }
      return false;
    },
  };
}
