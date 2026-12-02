// Offline sample data walk when the village server is not running.
import { withSampleMessage } from "./fleet-model.mjs";

export function nextSampleState(state, random = Math.random, now = new Date(), tick = 0) {
  const next = structuredClone(state);
  const ids = (next.buildings ?? []).map((b) => b.id);
  const movable = (next.villagers ?? []).filter((v) => v.status !== "done");
  if (movable.length > 0 && ids.length >= 2) {
    const villager = movable[Math.floor(random() * movable.length)];
    const choices = ids.filter((id) => id !== villager.at);
    villager.at = choices[Math.floor(random() * choices.length)];
    if (random() < 0.3) {
      villager.status =
        villager.status === "waiting"
          ? "working"
          : villager.status === "working"
            ? "waiting"
            : villager.status;
    }
    villager.lastSeenAt = now.toISOString();
  }
  if (next.fleet?.squads?.length) {
    next.fleet = withSampleMessage(next.fleet, now, tick, next.fleet.squads);
  }
  next.updatedAt = now.toISOString();
  return next;
}
