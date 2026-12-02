// @ts-nocheck
import { describe, expect, it } from "vitest";
import {
  HALL_ID,
  RUN_MS,
  coverageBar,
  coverageSentence,
  createFleetMotion,
  districtAt,
  fleetLayout,
  kindStyle,
  messageRoute,
  squadOfAgent,
  squadViews,
  withSampleMessage,
} from "../public/fleet-model.mjs";

const SQUADS_4 = [
  { id: "core", name: "Core Squad", focus: "API", shape: "pump_house", tone: 1 },
  { id: "ui", name: "UI Squad", focus: "Pages", shape: "library", tone: 3 },
  { id: "qa", name: "QA Squad", focus: "Tests", shape: "judging_stand", tone: 5 },
  { id: "ops", name: "Ops Squad", focus: "CI", shape: "launch_yard", tone: 8 },
];

describe("fleetLayout", () => {
  it("lays out 0, 4, and 8 squads without overlapping districts", () => {
    const empty = fleetLayout(true, []);
    expect(Object.keys(empty.tiles)).toEqual([HALL_ID]);

    const fourWide = fleetLayout(true, SQUADS_4);
    expect(Object.keys(fourWide.tiles).sort()).toEqual(["core", "hall", "ops", "qa", "ui"]);
    expect(fourWide.world.width).toBeGreaterThan(200);

    const eight = Array.from({ length: 8 }, (_, i) => ({ id: `sq${i}`, name: `Sq ${i}` }));
    const eightWide = fleetLayout(true, eight);
    const eightNarrow = fleetLayout(false, eight);
    expect(eightWide.wide).toBe(true);
    expect(eightNarrow.wide).toBe(false);
    const pts = Object.values(eightWide.tiles).map((p) => `${p.x},${p.y}`);
    expect(new Set(pts).size).toBe(9);
  });
});

describe("squadOfAgent and messageRoute", () => {
  it("routes messages between configured squads and town hall", () => {
    const squads = [...SQUADS_4, { id: "system_design", name: "System Design" }];
    expect(squadOfAgent("fleet-system-design-lead", squads)).toBe("system_design");
    expect(squadOfAgent("fleet-core-api", squads)).toBe("core");
    expect(squadOfAgent("unknown-helper", squads)).toBeNull();

    const layout = fleetLayout(true, squads);
    expect(messageRoute({ from: "fleet-core-lead", to: "ui" }, layout.tiles, squads)).toEqual({
      from: "core",
      to: ["ui"],
    });
    expect(
      messageRoute({ from: "fleet-qa-lead", to: "coordinator" }, layout.tiles, squads),
    ).toEqual({ from: "qa", to: [HALL_ID] });
    expect(messageRoute({ from: "core", to: "all" }, layout.tiles, squads)?.to).toHaveLength(
      squads.length - 1,
    );
  });
});

describe("coverageBar and squadViews", () => {
  it("splits coverage bar into exact sum width and formats sentence", () => {
    const cov = { built: 6, partial: 2, gap: 1, not_needed: 1, total: 10 };
    const segs = coverageBar(cov, 100);
    expect(segs.reduce((s, x) => s + x.width, 0)).toBe(100);
    expect(coverageSentence(cov)).toBe("Built 6 of 10. Partial 2. Gap 1. Not needed 1.");
  });

  it("merges configured squads with live active agents", () => {
    const views = squadViews(
      {
        squads: [
          { id: "core", members: 5, coverage: { built: 3, total: 5 }, active: ["fleet-core-lead"] },
        ],
      },
      SQUADS_4,
    );
    expect(views).toHaveLength(4);
    expect(views[0]).toMatchObject({ id: "core", leadActive: true, members: 5 });
    expect(views[1]).toMatchObject({ id: "ui", hasData: false, members: 0 });
  });
});

describe("fleet motion, hit-test, and sample messages", () => {
  it("animates fresh messages and locates hit districts", () => {
    const layout = fleetLayout(true, SQUADS_4);
    const hit = districtAt(layout.tiles.core.x + 5, layout.tiles.core.y, layout.tiles);
    expect(hit).toBe("core");

    const motion = createFleetMotion();
    const now = Date.now();
    motion.update(
      [
        {
          id: "m-1",
          at: new Date(now).toISOString(),
          from: "fleet-core-lead",
          to: "ui",
          kind: "handoff",
        },
      ],
      now,
      false,
      layout.tiles,
      SQUADS_4,
    );
    expect(motion.busy(now)).toBe(true);
    const mid = motion.frame(now + RUN_MS / 2, layout.tiles);
    expect(mid).toHaveLength(1);
    expect(mid[0].kind).toBe("handoff");
    expect(kindStyle("blocker")).toMatchObject({ label: "Blocker", shape: "bar" });

    const next = withSampleMessage({ squads: SQUADS_4, messages: [] }, new Date(now), 0, SQUADS_4);
    expect(next.messages).toHaveLength(1);
  });
});
