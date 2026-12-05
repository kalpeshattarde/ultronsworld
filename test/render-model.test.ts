// @ts-nocheck
import { describe, expect, it } from "vitest";
import { BUILDINGS, GATES, SAMPLE_STATE } from "../src/contract.mjs";
import {
  GRID_SIZE,
  TILES,
  WORLD,
  computeCameraView,
  cssToWorld,
  fanOffset,
  layoutNeighborhood,
  layoutTiles,
  projectPoint,
  resolveBuildingId,
  rotateGrid,
  routeCells,
  tileFor,
  worldToCss,
} from "../public/layout.mjs";
import { createMotion, STATUS_ALPHA, WALK_MS } from "../public/motion.mjs";
import {
  alertItems,
  buildingLevel,
  burnView,
  combinedAlerts,
  combinedMetrics,
  commitByLabel,
  conflictPairs,
  controlView,
  formatAgo,
  formatTokens,
  formatUsd,
  gateRows,
  heatLevel,
  heatPulse,
  mergeSessions,
  resolveBotKey,
  showcaseNote,
  sessionOfId,
  usageLine,
  gateView,
  labelForConnection,
  providerRoleLabel,
  sortLog,
  statusView,
  taskSummary,
  toolLabelForTopic,
  topicForVillager,
  truncate,
  villagerTargets,
} from "../public/render-model.mjs";
import { buildingAt, villagerAt } from "../public/scene.mjs";
import { renderPanel } from "../public/panel.mjs";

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
    expect(labelForConnection("showcase")).toBe("Snapshot");
    expect(labelForConnection("showcase", true)).toBe("Demo snapshot");
    expect(labelForConnection("something else")).toBe("Connecting");
    expect(statusView("waiting")).toMatchObject({ label: "Waiting", token: "warn" });
  });

  it("words the note over a read-only showcase", () => {
    expect(showcaseNote({ updatedAt: "2026-12-05T10:04:00.000Z" })).toBe(
      "Read-only snapshot from 2026-12-05, exported with UltronView. Nothing on this page reaches an agent.",
    );
    expect(showcaseNote({ updatedAt: "2026-12-05T10:04:00.000Z", demo: true })).toContain(
      "The builders are scripted; task levels and git are real.",
    );
    expect(showcaseNote(null)).toBe(
      "Read-only snapshot, exported with UltronView. Nothing on this page reaches an agent.",
    );
    expect(showcaseNote({ updatedAt: "not a time" })).not.toContain("from");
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
    expect(toolLabelForTopic("mechanic")).toMatch(/wrench/i);
    expect(toolLabelForTopic("security")).toMatch(/shield/i);
    expect(toolLabelForTopic("unknown-topic")).toMatch(/wrench/i);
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
    // The 3D village plans walks and jet hops from the destination and linear progress.
    expect(motion.frame("a", 100 + WALK_MS / 4)).toMatchObject({
      to: { col: 5, row: 1 },
      progress: 0.25,
    });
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

describe("3D rotation, top-down projection, zoom camera, and neighbour layout", () => {
  it("rotates grid symmetrically across 4 angles and projects top-down & iso", () => {
    const r0 = rotateGrid(1, 2, 0, GRID_SIZE);
    const r1 = rotateGrid(1, 2, 1, GRID_SIZE);
    const r2 = rotateGrid(1, 2, 2, GRID_SIZE);
    const r3 = rotateGrid(1, 2, 3, GRID_SIZE);
    const r4 = rotateGrid(1, 2, 4, GRID_SIZE);
    expect(r0).toEqual({ col: 1, row: 2 });
    expect(r1).toEqual({ col: GRID_SIZE - 2, row: 1 });
    expect(r2).toEqual({ col: GRID_SIZE - 1, row: GRID_SIZE - 2 });
    expect(r3).toEqual({ col: 2, row: GRID_SIZE - 1 });
    expect(r4).toEqual(r0);

    const pTop = projectPoint(5.5, 5.5, 40, { projection: "top", angle: 0 });
    expect(pTop.x).toBeCloseTo(0, 6);
    expect(pTop.y).toBeLessThan(0);
  });

  it("round-trips worldToCss and cssToWorld with zoom & pan camera view", () => {
    const view = computeCameraView(900, 650, WORLD, { zoom: 2.2, panX: 45, panY: -20 });
    const pt = worldToCss(120, -40, view);
    const back = cssToWorld(pt.x, pt.y, view);
    expect(back.x).toBeCloseTo(120, 6);
    expect(back.y).toBeCloseTo(-40, 6);
  });

  it("lays out neighbour islands without overlap and connects roads", () => {
    const nh = layoutNeighborhood([{ id: "a" }, { id: "b" }, { id: "c" }]);
    expect(nh.islands).toHaveLength(3);
    expect(nh.roads.length).toBeGreaterThanOrEqual(2);
    const origins = new Set(nh.islands.map((i) => `${i.originCol},${i.originRow}`));
    expect(origins.size).toBe(3);
  });

  it("hit-tests buildings and robots in rotated & top-down coordinates", () => {
    const opts = { angle: 1, projection: "top", originCol: 0, originRow: 0, span: GRID_SIZE };
    const ws = projectPoint(TILES.workshop.col + 0.5, TILES.workshop.row + 0.5, 10, opts);
    expect(buildingAt(ws.x, ws.y, [{ id: "workshop" }], TILES, opts)).toBe("workshop");

    const bot = projectPoint(5.5, 5.5, 10, opts);
    expect(villagerAt(bot.x, bot.y, [{ id: "bot1", col: 5.5, row: 5.5 }], opts)).toBe("bot1");

    // Picks the closest robot when two stand close together
    const bA = projectPoint(5.3, 5.3, 10, opts);
    const bB = projectPoint(5.6, 5.6, 10, opts);
    expect(
      villagerAt(
        bA.x,
        bA.y,
        [
          { id: "far", col: 5.6, row: 5.6 },
          { id: "near", col: 5.3, row: 5.3 },
        ],
        opts,
      ),
    ).toBe("near");
    expect(
      villagerAt(
        bB.x,
        bB.y,
        [
          { id: "near", col: 5.3, row: 5.3 },
          { id: "far", col: 5.6, row: 5.6 },
        ],
        opts,
      ),
    ).toBe("far");
  });

  it("returns domain-adapted tool labels when a project theme is passed", () => {
    expect(toolLabelForTopic("mechanic")).toContain("Torque");
    expect(toolLabelForTopic("designer", "video")).toContain("timeline");
    expect(toolLabelForTopic("mechanic", "email")).not.toBe("");
  });

  it("renders builder SVG tool icons cleanly without innerHTML", () => {
    const ids = new Map();
    const makeNode = (tag, ns) => {
      const n = {
        tagName: tag,
        ns,
        attrs: {},
        children: [],
        className: "",
        textContent: "",
        hidden: false,
        dataset: {},
        setAttribute(k, v) {
          this.attrs[k] = String(v);
        },
        addEventListener() {},
        append(...args) {
          this.children.push(...args);
        },
        replaceChildren(...args) {
          this.children = [...args];
        },
      };
      return n;
    };
    const fakeDoc = {
      createElement: (t) => makeNode(t, "html"),
      createElementNS: (ns, t) => makeNode(t, ns),
      getElementById(id) {
        if (!ids.has(id)) ids.set(id, makeNode("div", "html"));
        return ids.get(id);
      },
    };
    const prevDoc = globalThis.document;
    globalThis.document = fakeDoc;
    try {
      renderPanel(fakeDoc, {
        theme: { id: "video" },
        buildings: [
          {
            id: "market_hall",
            name: "Web App",
            about: "UI",
            tasks: { done: 1, review: 0, inProgress: 0, todo: 0 },
          },
        ],
        villagers: [
          {
            id: "sub:1:u1",
            name: "ui-designer",
            role: "subagent",
            agentType: "ui-designer",
            at: "market_hall",
            status: "working",
            activity: "Editing timeline.ts",
            lastSeenAt: new Date(NOW).toISOString(),
          },
        ],
        gates: {},
        git: { recent: [] },
        log: [],
      });
      const builders = ids.get("builders");
      const meta = builders.children[0].children[1];
      const svg = meta.children.find((c) => c?.tagName === "svg");
      expect(svg).toBeTruthy();
      expect(svg.ns).toBe("http://www.w3.org/2000/svg");
      expect(meta.children.some((c) => c?.textContent?.includes("timeline"))).toBe(true);
    } finally {
      globalThis.document = prevDoc;
    }
  });
});

/** Minimal DOM stand-in: nodes remember children, attributes, and their last listener per event. */
function fakeDom() {
  const ids = new Map();
  const makeNode = (tag: string, ns = "html") => ({
    tagName: tag,
    ns,
    attrs: {},
    children: [] as any[],
    listeners: {} as Record<string, (e: any) => void>,
    className: "",
    textContent: "",
    hidden: false,
    dataset: {} as Record<string, string>,
    setAttribute(k: string, v: unknown) {
      this.attrs[k] = String(v);
    },
    addEventListener(type: string, fn: (e: any) => void) {
      this.listeners[type] = fn;
    },
    append(...args: any[]) {
      this.children.push(...args);
    },
    replaceChildren(...args: any[]) {
      this.children = [...args];
    },
  });
  const doc = {
    createElement: (t: string) => makeNode(t),
    createElementNS: (ns: string, t: string) => makeNode(t, ns),
    getElementById(id: string) {
      if (!ids.has(id)) ids.set(id, makeNode("div"));
      return ids.get(id);
    },
  };
  const prevDoc = globalThis.document;
  globalThis.document = doc;
  return { doc, ids, restore: () => (globalThis.document = prevDoc) };
}

const press = (node: any) => node.listeners.click({ stopPropagation() {} });

describe("token burn, alerts and agent controls", () => {
  it("formats dollars and token counts", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(-3)).toBe("$0.00");
    expect(formatUsd(Number.NaN)).toBe("$0.00");
    expect(formatUsd(0.004)).toBe("<$0.01");
    expect(formatUsd(1.844)).toBe("$1.84");
    expect(formatUsd(12_345)).toBe("$12.3k");
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(412_300)).toBe("412k");
    expect(formatTokens(1_234_567)).toBe("1.2M");
  });

  it("colours each robot's heat ring from its alert and burn rate", () => {
    expect(heatLevel({})).toBe("none");
    expect(heatLevel({ usage: { costUsd: 0.2, tokens: 900 } })).toBe("normal");
    expect(heatLevel({ usage: { costUsd: 2 }, costPerMin: 0.8 })).toBe("high");
    expect(heatLevel({ alert: "budget" })).toBe("high");
    expect(heatLevel({ alert: "loop" })).toBe("alert");
    expect(heatLevel({ alert: "conflict", costPerMin: 0 })).toBe("alert");
    expect(usageLine({})).toBeNull();
    expect(
      usageLine({
        usage: { costUsd: 1.5, tokens: 412_000, model: "claude-opus-5-5" },
        costPerMin: 0.62,
      }),
    ).toBe("$1.50 · $0.62/min · 412k tokens · claude-opus-5-5");
  });

  it("builds the header burn pill and sums neighbour villages", () => {
    expect(burnView(undefined).show).toBe(false);
    const view = burnView({
      costUsd: 3.2,
      costPerMin: 0.75,
      calls: 4,
      tokens: 52_000,
      unpricedCalls: 1,
    });
    expect(view).toMatchObject({ show: true, total: "$3.20", rate: "$0.75/min", level: "high" });
    expect(view.title).toContain("4 model calls");
    expect(view.title).toContain("1 at unknown prices");
    const sum = combinedMetrics([
      { metrics: { costUsd: 1.1, costPerMin: 0.2, calls: 2, tokens: 10 } },
      { metrics: { costUsd: 2.2, costPerMin: -1, calls: 1, tokens: Number.NaN } },
      {},
    ]);
    expect(sum).toMatchObject({ costUsd: 3.3, costPerMin: 0.2, calls: 3, tokens: 10 });
  });

  it("offers controls only for a main agent whose session the server knows", () => {
    expect(sessionOfId("lead:abc")).toBe("abc");
    expect(sessionOfId("agent:chatgpt:c1")).toBe("c1");
    expect(sessionOfId("sub:abc:u1")).toBe("abc");
    expect(sessionOfId("sig:commit")).toBe("");
    const sessions = {
      abc: {
        paused: true,
        budgetUsd: 5,
        costUsd: 1.2,
        hold: null,
        pending: [{ callId: "x", tool: "Edit", kind: "paused" }],
      },
    };
    expect(controlView({ id: "lead:abc", role: "lead" }, sessions)).toMatchObject({
      session: "abc",
      paused: true,
      budgetUsd: 5,
      costUsd: 1.2,
      canApprove: true,
      canBlock: true,
    });
    expect(controlView({ id: "sub:abc:u1", role: "subagent" }, sessions)).toBeNull();
    expect(controlView({ id: "lead:zzz", role: "lead" }, sessions)).toBeNull();
    expect(controlView({ id: "lead:constructor", role: "lead" }, {})).toBeNull();
    expect(
      controlView({ id: "lead:abc", role: "lead" }, { abc: { hold: { kind: "loop" } } }),
    ).toMatchObject({ canApprove: true, canBlock: false, budgetUsd: null, pending: [] });
  });

  it("lists banner alerts with the first robot involved, at most four", () => {
    const items = alertItems([
      {
        id: "conflict|src/a.ts",
        kind: "conflict",
        names: ["Claude", "Codex"],
        villagers: ["lead:abc", "agent:chatgpt:c1"],
        reason: "Parallel edits on src/a.ts",
      },
      { id: "x", kind: "mystery", reason: "ignored" },
      { id: "approval|abc", kind: "approval", session: "abc", villagers: [], reason: "1 waiting" },
    ]);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      label: "Conflict",
      token: "stop",
      villager: "lead:abc",
      text: "Claude + Codex: Parallel edits on src/a.ts",
    });
    expect(items[1]).toMatchObject({ label: "Needs approval", villager: null, session: "abc" });
    expect(alertItems(new Array(9).fill({ kind: "loop", reason: "r" }))).toHaveLength(4);
    expect(alertItems(null)).toEqual([]);
  });

  it("renders the burn pill, the alert banner, and per-agent controls", () => {
    const { doc, ids, restore } = fakeDom();
    try {
      const sent: any[] = [];
      const picked: string[] = [];
      renderPanel(
        doc,
        {
          buildings: [{ id: "market_hall", name: "Web App", tasks: { done: 0, todo: 1 } }],
          villagers: [
            {
              id: "lead:abc",
              name: "Claude",
              role: "lead",
              provider: "claude",
              at: "market_hall",
              status: "waiting",
              activity: "Waiting for approval: Edit app.ts",
              lastSeenAt: new Date(NOW).toISOString(),
              alert: "loop",
              alertReason: "3 failures in a row",
              usage: { costUsd: 1.5, tokens: 2000 },
              costPerMin: 0.9,
            },
          ],
          sessions: {
            abc: {
              paused: false,
              budgetUsd: null,
              costUsd: 1.5,
              hold: { kind: "loop", reason: "3 failures in a row" },
              pending: [{ callId: "c1", tool: "Edit", target: "app.ts", kind: "loop" }],
            },
          },
          metrics: { costUsd: 1.5, costPerMin: 0.9, calls: 3, tokens: 2000 },
          alerts: [
            {
              id: "loop|lead:abc",
              kind: "loop",
              villagers: ["lead:abc"],
              names: ["Claude"],
              reason: "3 failures in a row",
            },
          ],
          gates: {},
          git: { recent: [] },
          log: [],
        },
        {
          now: NOW,
          onSelectBuilder: (k: string) => picked.push(k),
          onControl: (c: any) => sent.push(c),
        },
      );

      expect(ids.get("burn").hidden).toBe(false);
      expect(ids.get("burn").dataset.level).toBe("high");
      expect(ids.get("burn-total").textContent).toBe("$1.50");
      expect(ids.get("burn-rate").textContent).toBe("$0.90/min");

      const banner = ids.get("alert-banner");
      expect(banner.hidden).toBe(false);
      expect(banner.children).toHaveLength(1);
      press(banner.children[0].children.find((c: any) => c.textContent === "Show"));
      expect(picked).toEqual(["lead:abc"]);

      const row = ids.get("builders").children[0];
      expect(row.children.some((c: any) => c.textContent === "Waiting: Edit app.ts (loop)")).toBe(
        true,
      );
      const controls = row.children.find((c: any) => c.className === "row-controls");
      const button = (label: string) =>
        controls.children.find((c: any) => c.tagName === "button" && c.textContent === label);
      expect(
        controls.children.filter((c: any) => c.tagName === "button").map((c: any) => c.textContent),
      ).toEqual(["Pause", "Approve", "Block", "Set cap"]);
      press(button("Approve"));
      press(button("Block"));
      const input = controls.children.find((c: any) => c.tagName === "input");
      for (const value of ["2.5", "-1", ""]) {
        input.value = value;
        press(button("Set cap"));
      }
      expect(sent).toEqual([
        { session: "abc", action: "approve" },
        { session: "abc", action: "block" },
        { session: "abc", action: "budget", budgetUsd: 2.5 },
        { session: "abc", action: "budget", budgetUsd: null },
      ]);
    } finally {
      restore();
    }
  });
});

describe("combined view, robot keys, conflict beams and heat rings", () => {
  it("tags every village's alerts and lists them newest first", () => {
    const out = combinedAlerts([
      { id: "api", alerts: [{ id: "loop|lead:a", kind: "loop", at: "2026-12-04T10:00:01.000Z" }] },
      {
        id: "web",
        alerts: [
          { id: "conflict|src/x.ts", kind: "conflict", at: "2026-12-04T10:00:05.000Z" },
          null,
        ],
      },
      null,
      { id: "docs" },
    ]);
    expect(out.map((a) => [a.id, a.villageId, a.kind])).toEqual([
      ["web|conflict|src/x.ts", "web", "conflict"],
      ["api|loop|lead:a", "api", "loop"],
    ]);
    expect(combinedAlerts(undefined)).toEqual([]);
  });

  it("merges one session's spend and waiting calls across villages without changing them", () => {
    const api = {
      id: "api",
      sessions: {
        abc: {
          paused: false,
          budgetUsd: null,
          costUsd: 0.1,
          costPerMin: 0.2,
          hold: null,
          pending: [{ callId: "c1" }],
        },
      },
    };
    const web = {
      id: "web",
      sessions: {
        abc: {
          paused: true,
          budgetUsd: 5,
          costUsd: 0.2,
          costPerMin: 0.05,
          hold: { kind: "loop" },
          pending: [{ callId: "c2" }],
        },
        xyz: { costUsd: 1 },
      },
    };
    const merged = mergeSessions([api, web, null, { id: "docs", sessions: "bad" }]);
    expect(merged.abc).toMatchObject({
      paused: true,
      budgetUsd: 5,
      costUsd: 0.3,
      costPerMin: 0.25,
      hold: { kind: "loop" },
    });
    expect(merged.abc.pending.map((p) => p.callId)).toEqual(["c1", "c2"]);
    expect(merged.xyz).toMatchObject({ costUsd: 1, pending: [] });
    expect(api.sessions.abc.pending).toHaveLength(1);
    expect(controlView({ id: "lead:abc", role: "main" }, merged)).toMatchObject({
      session: "abc",
      paused: true,
      canBlock: true,
    });
  });

  it("resolves raw villager ids to scene keys without guessing from ':'", () => {
    const villages = [
      { id: "api", villagers: [{ id: "lead:abc" }, { id: "sub:abc:a1" }, { id: "lead:same" }] },
      { id: "web", villagers: [{ id: "lead:xyz" }, { id: "lead:same" }] },
    ];
    expect(resolveBotKey("api:lead:abc", villages, "web")).toBe("api:lead:abc");
    expect(resolveBotKey("lead:abc", villages, "web")).toBe("api:lead:abc");
    expect(resolveBotKey("sub:abc:a1", villages, "api")).toBe("api:sub:abc:a1");
    expect(resolveBotKey("lead:xyz", villages, "api")).toBe("web:lead:xyz");
    expect(resolveBotKey("lead:same", villages, "web")).toBe("web:lead:same");
    expect(resolveBotKey("lead:gone", villages, "web")).toBe("web:lead:gone");
    expect(resolveBotKey("lead:gone", villages, null)).toBe("api:lead:gone");
    expect(resolveBotKey("lead:x", [], null)).toBe("lead:x");
  });

  it("pairs robots in an edit conflict once, only when both are on screen, at most six", () => {
    const bot = (key: string, conflictWith: string | null = null) => ({
      _botKey: key,
      conflictWith,
    });
    const villages = [
      {
        id: "a",
        villagers: [bot("a:2", "a:1"), bot("a:1", "a:2"), bot("a:3", "b:9"), bot("a:4", "a:4")],
      },
      { id: "b", villagers: [bot("b:1", "a:1"), bot("b:2")] },
    ];
    expect(conflictPairs(villages)).toEqual([
      ["a:1", "a:2"],
      ["a:1", "b:1"],
    ]);
    const many = [
      {
        id: "m",
        villagers: Array.from({ length: 16 }, (_, i) => bot(`m:${i}`, `m:${i ^ 1}`)),
      },
    ];
    expect(conflictPairs(many)).toHaveLength(6);
    expect(conflictPairs(null)).toEqual([]);
  });

  it("keeps spend heat steady and flashes alerts unless motion is reduced", () => {
    expect(heatPulse("none", 1)).toBe(0);
    expect(heatPulse("bogus", 1)).toBe(0);
    expect(heatPulse("normal", 0.3)).toBe(heatPulse("normal", 1.7));
    expect(heatPulse("high", 0.3)).toBeGreaterThan(heatPulse("normal", 0.3));
    expect(heatPulse("alert", 0)).toBeCloseTo(1);
    expect(heatPulse("alert", 0.25)).toBeCloseTo(0.3);
    expect(heatPulse("alert", 0.25, true)).toBe(1);
  });
});
