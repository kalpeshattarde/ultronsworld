// @ts-nocheck
import { describe, expect, it } from "vitest";
import {
  FOUNDER,
  LINK_KINDS,
  buildOrg,
  commLinks,
  externalNodes,
  orgTitle,
  sessionOf,
} from "../public/agents-model.mjs";
import {
  CARD_H,
  CARD_W,
  chartScale,
  clipToCard,
  layoutOrg,
  orgEdgePath,
  splitRows,
} from "../public/agents-view.mjs";

const NOW = Date.parse("2026-12-03T12:00:00.000Z");

describe("agents-model org hierarchy & communication graph", () => {
  it("derives readable company roles and session ids", () => {
    expect(sessionOf("lead:s1")).toBe("s1");
    expect(sessionOf("sub:s1:a2")).toBe("s1");
    expect(orgTitle({ role: "lead", name: "Claude Code" })).toBe("Tech Lead");
    expect(orgTitle({ role: "subagent", name: "security-auditor" })).toBe("Security Auditor");
    expect(orgTitle({ role: "subagent", name: "ui-designer" })).toBe("Product Designer");
    expect(orgTitle({ role: "chatgpt" })).toBe("Staff Engineer");
  });

  it("builds Founder -> Team -> Agent -> Subagent hierarchy and live links", () => {
    const villages = [
      {
        id: "web",
        name: "Web App",
        villagers: [
          { id: "lead:s1", name: "Claude Code", role: "lead", status: "working", at: "workshop" },
          {
            id: "sub:s1:b1",
            name: "backend-mechanic",
            role: "subagent",
            status: "working",
            at: "workshop",
          },
          { id: "agent:local:s2", name: "Local LLM", role: "local", status: "idle", at: "archive" },
        ],
        links: [
          {
            id: "k1",
            at: new Date(NOW - 3000).toISOString(),
            from: "lead:s1",
            to: "sub:s1:b1",
            kind: "handoff",
            subject: "Assigned: backend-mechanic",
          },
          {
            id: "k2",
            at: new Date(NOW - 2000).toISOString(),
            from: "founder",
            to: "lead:s1",
            kind: "handoff",
            subject: "New request",
          },
        ],
        fleet: {
          messages: [
            {
              id: "m1",
              at: new Date(NOW - 1000).toISOString(),
              from: "fleet-qa-lead",
              to: "Claude Code",
              kind: "question",
              subject: "Check auth tests?",
            },
          ],
        },
      },
    ];

    const org = buildOrg(villages);
    expect(org.nodes[0]).toMatchObject({ key: FOUNDER, kind: "founder" });
    expect(org.nodes.find((n) => n.key === "team:web")?.parent).toBe(FOUNDER);
    expect(org.nodes.find((n) => n.key === "web:lead:s1")?.parent).toBe("team:web");
    expect(org.nodes.find((n) => n.key === "web:sub:s1:b1")?.parent).toBe("web:lead:s1");

    const links = commLinks(villages, { nowMs: NOW });
    expect(LINK_KINDS).toContain("handoff");
    expect(links.some((l) => l.from === "web:lead:s1" && l.to === "web:sub:s1:b1")).toBe(true);
    expect(links.some((l) => l.from === "ext:fleet-qa-lead" && l.to === "web:lead:s1")).toBe(true);
    // Active co-located agents at workshop automatically form a pairing link
    expect(links.some((l) => l.pairing)).toBe(true);

    const ext = externalNodes(links);
    expect(ext.map((e) => e.name)).toContain("fleet-qa-lead");

    const layout = layoutOrg(org, ext);
    expect(layout.width).toBeGreaterThan(CARD_W);
    expect(layout.height).toBeGreaterThan(CARD_H);
    for (const node of [...org.nodes, ...ext]) {
      const p = layout.pos.get(node.key);
      expect(p).toBeTruthy();
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }
  });
});

/** Founder -> teams -> leads (-> two subagents on the first two leads). */
function wideOrg(teams = ["a", "b", "c"]) {
  const nodes = [{ key: FOUNDER, depth: 0 }];
  for (const t of teams) {
    nodes.push({ key: `team:${t}`, parent: FOUNDER, depth: 1 });
    for (let i = 0; i < 5; i += 1) {
      nodes.push({ key: `${t}:lead:${i}`, parent: `team:${t}`, depth: 2 });
      if (i < 2) {
        for (let j = 0; j < 2; j += 1) {
          nodes.push({ key: `${t}:sub:${i}:${j}`, parent: `${t}:lead:${i}`, depth: 3 });
        }
      }
    }
  }
  return {
    nodes,
    edges: nodes.filter((n) => n.parent).map((n) => ({ from: n.parent, to: n.key })),
  };
}

function overlapping(layout) {
  const ps = [...layout.pos.values()];
  let count = 0;
  for (let i = 0; i < ps.length; i += 1) {
    for (let j = i + 1; j < ps.length; j += 1) {
      if (Math.abs(ps[i].x - ps[j].x) < CARD_W && Math.abs(ps[i].y - ps[j].y) < CARD_H) count += 1;
    }
  }
  return count;
}

describe("agents chart layout", () => {
  it("splits teams into rows that keep their order and minimise the widest row", () => {
    expect(splitRows([5, 5, 5, 5], 2, 0)).toEqual([
      [0, 2],
      [2, 4],
    ]);
    expect(splitRows([10, 1, 1, 1], 2, 0)).toEqual([
      [0, 1],
      [1, 4],
    ]);
    expect(splitRows([3], 4)).toEqual([[0, 1]]);
    expect(splitRows([], 3)).toEqual([]);
  });

  it("keeps one row without a box and wraps a wide company to fit a landscape box", () => {
    const org = wideOrg();
    const flat = layoutOrg(org);
    expect(flat.rows).toBe(1);
    expect(flat.wrap).toBeNull();

    const box = { width: 1000, height: 560 };
    const wrapped = layoutOrg(org, [], { box });
    expect(wrapped.rows).toBeGreaterThan(1);
    expect(overlapping(wrapped)).toBe(0);
    const fit = (l) => Math.min(box.width / l.width, box.height / l.height);
    expect(fit(wrapped)).toBeGreaterThan(fit(flat));

    // A very wide box keeps the single tidy row.
    expect(layoutOrg(org, [], { box: { width: 4000, height: 600 } }).rows).toBe(1);
  });

  it("routes later rows along the left spine and earlier rows straight down", () => {
    const org = wideOrg();
    const lay = layoutOrg(org, [], { box: { width: 1000, height: 560 } });
    const later = org.nodes.find((n) => n.parent === FOUNDER && lay.pos.get(n.key).row > 0);
    const first = org.nodes.find((n) => n.parent === FOUNDER && lay.pos.get(n.key).row === 0);
    expect(later).toBeTruthy();
    expect(orgEdgePath(lay, FOUNDER, later.key)).toContain(`H${lay.wrap.spineX}`);
    expect(orgEdgePath(lay, FOUNDER, first.key)).not.toContain(`H${lay.wrap.spineX}`);
    // The spine sits left of every card.
    for (const p of lay.pos.values()) expect(p.x - CARD_W / 2).toBeGreaterThan(lay.wrap.spineX);
    expect(orgEdgePath(lay, FOUNDER, "missing")).toBe("");
  });

  it("clips links at card edges and scales the chart to its box", () => {
    const c = { x: 100, y: 100 };
    expect(clipToCard(c, { x: 400, y: 100 }, 0)).toEqual({ x: 100 + CARD_W / 2, y: 100 });
    expect(clipToCard(c, { x: 100, y: 400 }, 4)).toEqual({ x: 100, y: 100 + CARD_H / 2 + 4 });
    expect(clipToCard(c, { x: 110, y: 105 })).toEqual({ x: 110, y: 105 });
    expect(clipToCard(c, c)).toEqual(c);

    const chart = { width: 2000, height: 500 };
    expect(chartScale("fit", chart, { width: 1000, height: 1000 })).toBeCloseTo(0.5);
    expect(chartScale("fit", chart, { width: 400, height: 400 })).toBe(0.5);
    expect(chartScale("fit", { width: 100, height: 100 }, { width: 900, height: 900 })).toBe(1.4);
    expect(chartScale("fit", chart, { width: 0, height: 0 })).toBe(1);
    expect(chartScale(0.8, chart, { width: 10, height: 10 })).toBe(0.8);
    expect(chartScale(9, chart, null)).toBe(2.5);
  });
});
