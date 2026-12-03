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
import { CARD_H, CARD_W, layoutOrg } from "../public/agents-view.mjs";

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
