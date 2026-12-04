// @ts-nocheck
import { afterEach, describe, expect, it, vi } from "vitest";
import { heatLevel } from "../public/render-model.mjs";
import { DEFAULT_CONFIG, loadConfig } from "../src/config.mjs";
import { buildDemoScript, buildDemoSteps, DEMO_CYCLE_MS, startDemo } from "../src/demo.mjs";
import { applyEvent, createVillage, prune } from "../src/event-model.mjs";
import { validateEvent } from "../src/server.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EXAMPLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "examples");
const T0 = Date.parse("2026-12-04T10:00:00.000Z");
const iso = (ms) => new Date(T0 + ms).toISOString();

/** Replay the demo script through the real reducer, pruning every 2s like the server does. */
function replay(config, untilMs, cycles = 1) {
  const { steps, cycleMs } = buildDemoScript(config);
  const timeline = [];
  for (let c = 0; c < cycles; c += 1) {
    for (const s of steps) timeline.push({ at: c * cycleMs + s.at, ev: s.ev });
  }
  for (let t = 2000; t <= untilMs; t += 2000) timeline.push({ at: t, prune: true });
  timeline.sort((a, b) => a.at - b.at || (a.prune ? 1 : -1));
  let state = createVillage({ demo: true, nowIso: iso(0), config });
  for (const item of timeline) {
    if (item.at > untilMs) break;
    if (item.prune) {
      state = prune(state, iso(item.at));
      continue;
    }
    const valid = validateEvent({ ...item.ev, ts: iso(item.at) }, config.gates);
    expect(valid, JSON.stringify(item.ev)).toBeTruthy();
    state = applyEvent(state, valid, iso(item.at), config);
  }
  return state;
}

const lead = (s) => s.villagers.find((v) => v.id === "lead:demo0000demo");
const conflicts = (s) => s.villagers.filter((v) => v.alert === "conflict");

describe("the 20-second demo loop", () => {
  it("fits one 20-second loop, and every event passes the server's validation", async () => {
    for (const config of [DEFAULT_CONFIG, await loadConfig(EXAMPLES)]) {
      const { steps, cycleMs } = buildDemoScript(config);
      expect(cycleMs).toBe(20_000);
      expect(DEMO_CYCLE_MS).toBe(20_000);
      expect(steps.every((s) => s.at >= 0 && s.at < cycleMs)).toBe(true);
      expect(steps.map((s) => s.at)).toEqual([...steps.map((s) => s.at)].sort((a, b) => a - b));
      for (const { ev } of steps)
        expect(validateEvent(ev, config.gates), JSON.stringify(ev)).toBeTruthy();
      expect(buildDemoSteps(config)).toHaveLength(steps.length);
    }
  });

  it("plays conflict, then a costly retry loop, then the circuit breaker", async () => {
    const config = await loadConfig(EXAMPLES);

    // ~3.5s: Codex and a subagent edit the same file. Both robots glow crimson and are joined.
    let s = replay(config, 3500);
    const pair = conflicts(s);
    expect(pair.map((v) => v.id).sort()).toEqual([
      "agent:chatgpt:democodex01",
      "sub:demo0000demo:demo-a2",
    ]);
    expect(pair.every((v) => heatLevel(v) === "alert")).toBe(true);
    expect(s.links.some((l) => l.kind === "conflict")).toBe(true);
    expect(s.alerts.some((a) => a.kind === "conflict")).toBe(true);

    // ~6.5s: Codex has finished, so the conflict is over.
    s = replay(config, 6500);
    expect(conflicts(s)).toEqual([]);
    expect(s.alerts.some((a) => a.kind === "conflict")).toBe(false);

    // The retry loop: teal, then amber once $/min passes the high-burn line, then crimson.
    s = replay(config, 9100);
    expect(heatLevel(lead(s))).toBe("normal");
    s = replay(config, 10_500);
    expect(heatLevel(lead(s))).toBe("high");
    expect(lead(s).costPerMin).toBeGreaterThanOrEqual(0.5);
    s = replay(config, 12_900);
    expect(lead(s).alert).toBe("loop");
    expect(heatLevel(lead(s))).toBe("alert");
    expect(s.sessions.demo0000demo.hold?.kind).toBe("loop");

    // ~15s: the next tool call is held for Approve or Block, while $/min is still spiking.
    s = replay(config, 15_000);
    expect(lead(s).status).toBe("waiting");
    expect(s.sessions.demo0000demo.pending).toHaveLength(1);
    expect(s.sessions.demo0000demo.pending[0]).toMatchObject({ callId: "demohold", kind: "loop" });
    expect(lead(s).costPerMin).toBeGreaterThan(2);

    // ~19.5s: everyone has left, ready for the next loop.
    s = replay(config, 19_500);
    expect(s.villagers.filter((v) => !v.id.startsWith("commit:"))).toEqual([]);
    expect(Object.keys(s.sessions)).toEqual([]);
  });

  it("starts every loop clean: no stale conflict and no leftover heat", async () => {
    const config = await loadConfig(EXAMPLES);
    // Just after Codex's edit in the second loop, before the subagent's.
    const s = replay(config, 20_000 + 2400, 2);
    expect(conflicts(s)).toEqual([]);
    expect(heatLevel(lead(s))).toBe("normal");
    expect(s.sessions.demo0000demo.hold ?? null).toBe(null);
  });
});

describe("startDemo", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the opening events at once, the rest on time, loops, and stops cleanly", () => {
    vi.useFakeTimers();
    const script = {
      cycleMs: 1000,
      steps: [
        { at: 0, ev: { v: 1, event: "SessionStart", session: "a" } },
        { at: 400, ev: { v: 1, event: "Stop", session: "a" } },
      ],
    };
    const seen = [];
    const stop = startDemo((ev) => seen.push(ev.event), { script });
    expect(seen).toEqual(["SessionStart"]);
    vi.advanceTimersByTime(400);
    expect(seen).toEqual(["SessionStart", "Stop"]);
    vi.advanceTimersByTime(600);
    expect(seen).toEqual(["SessionStart", "Stop", "SessionStart"]);
    stop();
    vi.advanceTimersByTime(5000);
    expect(seen).toHaveLength(3);
  });

  it("waits for the offset before the first loop", () => {
    vi.useFakeTimers();
    const seen = [];
    const stop = startDemo((ev) => seen.push(ev.event), {
      offsetMs: 3500,
      script: {
        cycleMs: 1000,
        steps: [{ at: 0, ev: { v: 1, event: "SessionStart", session: "a" } }],
      },
    });
    expect(seen).toEqual([]);
    vi.advanceTimersByTime(3500);
    expect(seen).toEqual(["SessionStart"]);
    stop();
  });
});
