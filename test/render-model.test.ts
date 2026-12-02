// @ts-nocheck
import { describe, expect, it } from "vitest";
import { BUILDINGS, GATES, SAMPLE_STATE } from "../src/contract.mjs";
import {
  TILES,
  fanOffset,
  layoutTiles,
  resolveBuildingId,
  routeCells,
  tileFor,
} from "../public/layout.mjs";
import { createMotion, STATUS_ALPHA, WALK_MS } from "../public/motion.mjs";
import {
  buildingLevel,
  commitByLabel,
  formatAgo,
  gateRows,
  gateView,
  labelForConnection,
  providerRoleLabel,
  sortLog,
  statusView,
  taskSummary,
  topicForVillager,
  truncate,
  villagerTargets,
} from "../public/render-model.mjs";

const NOW = Date.parse("2026-12-02T16:40:00.000Z");

describe("layout", () => {
  it("gives every canonical building a unique tile", () => {
    const canonicalIds = Object.keys(TILES);
    const keys = canonicalIds.map((id) => {
      const tile = TILES[id];
      expect(tile).toBeDefined();
      return `${tile.col},${tile.row}`;
    });
    expect(new Set(keys).size).toBe(canonicalIds.length);
  });

  it("places arbitrary custom building lists on unique non-overlapping tiles", () => {
    const custom = [
      { id: "api" },
      { id: "web" },
      { id: "db" },
      { id: "docs" },
      { id: "proving_ground" },
      { id: "gatehouse" },
      { id: "town_square" },
    ];
    const tiles = layoutTiles(custom);
    expect(Object.keys(tiles).sort()).toEqual(custom.map((b) => b.id).sort());
    const coords = Object.values(tiles).map((t) => `${t.col},${t.row}`);
    expect(new Set(coords).size).toBe(custom.length);
    expect(tiles.town_square).toEqual(TILES.town_square);
  });

  it("routes from one anchor to another in straight steps", () => {
    const cells = routeCells({ col: 1, row: 7 }, { col: 4, row: 4 });
    expect(cells[0]).toEqual({ col: 1, row: 7 });
    expect(cells.at(-1)).toEqual({ col: 4, row: 4 });
    for (let i = 1; i < cells.length; i += 1) {
      const step =
        Math.abs(cells[i].col - cells[i - 1].col) + Math.abs(cells[i].row - cells[i - 1].row);
      expect(step).toBe(1);
    }
  });
});

describe("villagerTargets", () => {
  const villager = (id, at) => ({
    id,
    name: id,
    role: "subagent",
    agentType: null,
    at,
    activity: "",
    status: "working",
    lastSeenAt: "",
  });

  it("fans multiple villagers out at one building, each on its own spot", () => {
    const state = {
      villagers: [villager("a", "workshop"), villager("b", "workshop"), villager("c", "workshop")],
    };
    const targets = villagerTargets(state, TILES);
    expect(targets).toHaveLength(3);
    const spots = new Set(targets.map((t) => `${t.col.toFixed(3)},${t.row.toFixed(3)}`));
    expect(spots.size).toBe(3);
    const base = TILES.workshop;
    for (const t of targets) {
      const distance = Math.hypot(t.col - base.col, t.row - base.row);
      expect(distance).toBeGreaterThan(0.5);
    }
  });

  it("is deterministic, whatever order the villagers arrive in", () => {
    const list = [
      villager("z", "archive"),
      villager("m", "archive"),
      villager("a", "archive"),
      villager("q", "vault"),
    ];
    const first = villagerTargets({ villagers: list }, TILES);
    const second = villagerTargets({ villagers: [...list].reverse() }, TILES);
    expect(second).toEqual(first);
  });

  it("sends unknown building ids to the town square", () => {
    const [lost] = villagerTargets({ villagers: [villager("ghost", "no_such_building")] }, TILES);
    expect(lost.at).toBe("town_square");
    expect(lost.col).toBeCloseTo(TILES.town_square.col + fanOffset(0, 1).dc, 9);
    expect(lost.row).toBeCloseTo(TILES.town_square.row + fanOffset(0, 1).dr, 9);
  });

  it("does not treat prototype names as buildings", () => {
    expect(resolveBuildingId("constructor")).toBe("town_square");
    expect(resolveBuildingId("__proto__")).toBe("town_square");
    expect(tileFor("toString")).toBe(TILES.town_square);
  });

  it("handles the sample state and empty input", () => {
    const tiles = layoutTiles(BUILDINGS);
    const targets = villagerTargets(SAMPLE_STATE, tiles);
    expect(targets).toHaveLength(SAMPLE_STATE.villagers.length);
    expect(villagerTargets({}, tiles)).toEqual([]);
    expect(villagerTargets(undefined, tiles)).toEqual([]);
  });
});

describe("buildingLevel", () => {
  it("is the done count and guards bad input", () => {
    expect(buildingLevel({ done: 4, review: 1, inProgress: 2, todo: 9 })).toBe(4);
    expect(buildingLevel(undefined)).toBe(0);
    expect(buildingLevel({ done: -3 })).toBe(0);
    expect(buildingLevel({ done: "x" })).toBe(0);
    expect(buildingLevel({ done: 2.9 })).toBe(2);
    expect(taskSummary({ done: 1, review: 0, inProgress: 2, todo: 3 })).toBe(
      "Done 1 · Review 0 · In progress 2 · To do 3",
    );
  });
});

describe("gateView", () => {
  it("maps statuses to label, tone, and shape", () => {
    expect(gateView({ status: "pass", at: null })).toMatchObject({
      label: "Pass",
      token: "ok",
      shape: "circle",
    });
    expect(gateView({ status: "fail", at: null })).toMatchObject({
      label: "Fail",
      token: "stop",
      shape: "square",
    });
    expect(gateView({ status: "running", at: null })).toMatchObject({
      label: "Running",
      token: "warn",
      shape: "triangle",
    });
    expect(gateView(undefined)).toMatchObject({
      status: "unknown",
      label: "Not run yet",
      token: "muted",
      shape: "ring",
    });
  });

  it("returns every gate in order with names", () => {
    const rows = gateRows(SAMPLE_STATE.gates, Object.fromEntries(GATES.map((g) => [g.id, g.name])));
    expect(rows.map((r) => r.id)).toEqual(GATES.map((g) => g.id));
  });
});

describe("formatAgo and small helpers", () => {
  it("formats relative times safely", () => {
    expect(formatAgo(null, NOW)).toBe("never");
    expect(formatAgo("2026-12-02T16:39:30.000Z", NOW)).toBe("just now");
    expect(formatAgo("2026-12-02T16:37:00.000Z", NOW)).toBe("3 min ago");
    expect(formatAgo("2026-12-02T14:40:00.000Z", NOW)).toBe("2 h ago");
    expect(formatAgo("2026-11-29T16:40:00.000Z", NOW)).toBe("3 d ago");
  });

  it("reads commit labels from config map with fallback", () => {
    expect(commitByLabel("claude-code")).toBe("Claude Code");
    expect(commitByLabel("antigravity")).toBe("Antigravity");
    expect(commitByLabel("cursor", { cursor: "Cursor" })).toBe("Cursor");
    expect(commitByLabel("someone")).toBe("Other");
    expect(truncate("long-agent-name-here", 10)).toHaveLength(10);
    expect(labelForConnection("live", true)).toBe("Live demo");
    expect(statusView("waiting")).toMatchObject({ label: "Waiting", token: "warn" });
  });

  it("maps agent roles and topics to engineering animations", () => {
    expect(providerRoleLabel({ role: "chatgpt" })).toBe("ChatGPT / Codex");
    expect(providerRoleLabel({ role: "local" })).toBe("Local LLM");
    expect(topicForVillager({ agentType: "security-auditor" })).toBe("security");
    expect(topicForVillager({ agentType: "ui-designer" })).toBe("designer");
    expect(topicForVillager({ agentType: "qa-tester" })).toBe("tester");
    expect(topicForVillager({ agentType: "backend-mechanic" })).toBe("mechanic");
    expect(topicForVillager({ agentType: "prompt-engineer", at: "town_square" })).toBe("ai");
    expect(topicForVillager({ at: "gatehouse", activity: "Committing changes" })).toBe("devops");
    expect(topicForVillager({ at: "archive", activity: "Reading guide.md" })).toBe("writer");
  });

  it("sorts the log newest first and drops unreadable entries", () => {
    const log = [
      { at: "2026-12-02T16:00:00.000Z", who: "a", text: "old" },
      { at: "garbage", who: "b", text: "bad" },
      { at: "2026-12-02T16:30:00.000Z", who: "c", text: "new" },
    ];
    expect(sortLog(log).map((e) => e.text)).toEqual(["new", "old"]);
  });
});

describe("motion", () => {
  it("walks over WALK_MS and snaps under reduced motion", () => {
    const motion = createMotion();
    const statuses = new Map([["a", "working"]]);
    motion.update([{ id: "a", col: 1, row: 1 }], statuses, 0, false);
    motion.update([{ id: "a", col: 5, row: 1 }], statuses, 100, false);
    expect(motion.frame("a", 100).walking).toBe(true);
    expect(motion.frame("a", 100 + WALK_MS / 2).col).toBeCloseTo(3, 9);
    expect(motion.frame("a", 100 + WALK_MS).walking).toBe(false);
    expect(motion.frame("a", 100 + WALK_MS).col).toBe(5);

    const m2 = createMotion();
    m2.update([{ id: "a", col: 1, row: 1 }], statuses, 0, true);
    m2.update([{ id: "a", col: 5, row: 1 }], statuses, 10, true);
    expect(m2.frame("a", 10, true)).toMatchObject({ col: 5, walking: false });

    m2.update([{ id: "a", col: 5, row: 1 }], new Map([["a", "done"]]), 10, false);
    expect(m2.frame("a", 10 + 1500).alpha).toBeCloseTo(STATUS_ALPHA.done, 6);
  });
});
