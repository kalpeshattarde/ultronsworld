// @ts-nocheck
import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../src/config.mjs";
import {
  applyControl,
  applyEvent,
  createVillage,
  gateDecision,
  pendingCall,
  prune,
  publicState,
  villagerIdFor,
} from "../src/event-model.mjs";

const T = (s: number) => new Date(Date.UTC(2026, 11, 3, 12, 0, 0) + s * 1000).toISOString();
const A = "sessA0000001";
const B = "sessB0000001";
const ev = (e: any, session = A) => ({ v: 1, session, ...e });
const pre = (tool: string, p?: string, extra: any = {}, session = A) =>
  ev({ event: "PreToolUse", tool, path: p, ...extra }, session);
const gate = (event: string, category: string, extra: any = {}, session = A) =>
  ev({ event, tool: "Bash", bash: { program: "npm", category }, ...extra }, session);
const usage = (u: any, extra: any = {}, session = A) =>
  ev({ event: "Usage", usage: u, ...extra }, session);
const guarded = (callId: string, waitMs = 60_000, tool = "Edit", p = "src/app.ts") =>
  pre(tool, p, { control: { callId, gatePending: true, waitMs } });

const run = (steps: Array<[number, any]>, state = createVillage({ nowIso: T(0) })) =>
  steps.reduce((s, [t, e]) => applyEvent(s, e, T(t), DEFAULT_CONFIG), state);
const control = (s: any, cmd: any, t: number) => applyControl(s, { session: A, ...cmd }, T(t));
const villager = (s: any, id: string) => s.villagers.find((v: any) => v.id === id);
const lead = (s: any, session = A) => villager(s, `lead:${session}`);
const failures = (from: number, n: number) =>
  Array.from(
    { length: n },
    (_, i) => [from + i, gate("PostToolUseFailure", "tests")] as [number, any],
  );

describe("villagerIdFor", () => {
  it("maps events to the same ids the village uses", () => {
    expect(villagerIdFor({ session: A })).toBe(`lead:${A}`);
    expect(villagerIdFor({ session: A, provider: "claude" })).toBe(`lead:${A}`);
    expect(villagerIdFor({ session: A, provider: "chatgpt" })).toBe(`agent:chatgpt:${A}`);
    expect(villagerIdFor({ session: A, agentId: "x1" })).toBe(`sub:${A}:x1`);
  });
});

describe("usage and burn", () => {
  it("adds cost to the session, robot, building, and totals", () => {
    const s = run([
      [0, pre("Edit", "src/app.ts")],
      [
        10,
        usage({ model: "claude-opus-5-5", inputTokens: 1000, outputTokens: 500, costUsd: 0.25 }),
      ],
      [20, usage({ model: "claude-opus-5-5", inputTokens: 1_000_000 })],
    ]);
    expect(s.metrics).toMatchObject({
      costUsd: 4.25,
      tokens: 1_001_500,
      inputTokens: 1_001_000,
      outputTokens: 500,
      calls: 2,
      unpricedCalls: 0,
      costPerMin: 4.25,
    });
    expect(s.sessions[A]).toMatchObject({ costUsd: 4.25, calls: 2, costPerMin: 4.25 });
    expect(lead(s).usage).toEqual({
      costUsd: 4.25,
      tokens: 1_001_500,
      calls: 2,
      model: "claude-opus-5-5",
    });
    expect(lead(s).costPerMin).toBe(4.25);
    expect(s.buildings.find((b) => b.id === "engine_house")).toMatchObject({
      costUsd: 4.25,
      tokens: 1_001_500,
    });
  });

  it("counts unpriced models as calls without dollars", () => {
    const s = run([[0, usage({ model: "llama-3.3-70b", inputTokens: 500 })]]);
    expect(s.metrics).toMatchObject({ costUsd: 0, tokens: 500, calls: 1, unpricedCalls: 1 });
  });

  it("averages burn over the window and lets old spend age out", () => {
    let s = run([
      [0, usage({ costUsd: 1 })],
      [60, usage({ costUsd: 1 })],
    ]);
    expect(s.metrics.costPerMin).toBe(2);
    s = prune(s, T(180));
    expect(s.metrics.costPerMin).toBeCloseTo(0.6667, 4);
    s = prune(s, T(400));
    expect(s.metrics.costPerMin).toBe(0);
    expect(s.sessions[A].costPerMin).toBe(0);
    expect(s.metrics.costUsd).toBe(2);
  });
});

describe("loop detector", () => {
  it("flags three failures in a row and holds the session", () => {
    const s = run(failures(0, 3));
    expect(lead(s).alert).toBe("loop");
    expect(lead(s).alertReason).toMatch(/3 failures in a row/);
    expect(s.alerts.map((a) => a.kind)).toEqual(["loop"]);
    expect(gateDecision(s, A)).toMatchObject({ hold: true, kind: "loop" });
  });

  it("a success in between resets the failure streak", () => {
    const s = run([
      ...failures(0, 2),
      [2, gate("PostToolUse", "tests")],
      [3, gate("PostToolUseFailure", "tests")],
    ]);
    expect(lead(s).alert).toBeUndefined();
    expect(gateDecision(s, A).hold).toBe(false);
  });

  it("flags the same edit five times inside a minute, but not four", () => {
    const edits = [0, 5, 10, 15, 20].map((t) => [t, pre("Edit", "src/app.ts")] as [number, any]);
    expect(lead(run(edits.slice(0, 4))).alert).toBeUndefined();
    const s = run(edits);
    expect(lead(s).alert).toBe("loop");
    expect(lead(s).alertReason).toBe(
      "Edit app.ts repeated 5x in 20s with no passing check or commit",
    );
  });

  it("a passing check or a commit resets the repeat count", () => {
    const edits = (from: number) =>
      [0, 1, 2].map((i) => [from + i, pre("Edit", "src/app.ts")] as [number, any]);
    const afterPass = run([...edits(0), [3, gate("PostToolUse", "tests")], ...edits(4)]);
    expect(lead(afterPass).alert).toBeUndefined();
    const afterCommit = run([...edits(0), [3, gate("PreToolUse", "git_commit")], ...edits(4)]);
    expect(lead(afterCommit).alert).toBeUndefined();
  });

  it("spaced-out repeats are not a loop", () => {
    const s = run([0, 20, 40, 61, 75].map((t) => [t, pre("Edit", "src/app.ts")]));
    expect(lead(s).alert).toBeUndefined();
  });

  it("a new prompt clears the loop alert and its hold", () => {
    const s = run([...failures(0, 3), [5, ev({ event: "UserPromptSubmit" })]]);
    expect(lead(s).alert).toBeUndefined();
    expect(s.alerts).toEqual([]);
    expect(gateDecision(s, A).hold).toBe(false);
  });
});

describe("conflict detector", () => {
  it("flags two sessions writing the same file within two minutes", () => {
    const s = run([
      [0, pre("Edit", "src/app.ts")],
      [30, pre("Write", "src/app.ts", { provider: "chatgpt" }, B)],
    ]);
    const codex = `agent:chatgpt:${B}`;
    expect(lead(s)).toMatchObject({ alert: "conflict", alertPath: "src/app.ts", alertWith: codex });
    expect(villager(s, codex)).toMatchObject({
      alert: "conflict",
      alertPath: "src/app.ts",
      alertWith: `lead:${A}`,
    });
    expect(s.links).toContainEqual(
      expect.objectContaining({ kind: "conflict", from: codex, to: `lead:${A}` }),
    );
    expect(s.alerts).toHaveLength(1);
    expect(s.alerts[0]).toMatchObject({ kind: "conflict", path: "src/app.ts" });
    expect(s.alerts[0].villagers.sort()).toEqual([codex, `lead:${A}`].sort());
    expect(gateDecision(s, A)).toMatchObject({ hold: true, kind: "conflict" });
    expect(gateDecision(s, B)).toMatchObject({ hold: true, kind: "conflict" });
  });

  it("ignores the same session, reads, and writes outside the window", () => {
    const s = run([
      [0, pre("Edit", "src/app.ts")],
      [5, pre("Edit", "src/app.ts", { agentId: "helper1", agentType: "qa" })],
      [10, pre("Read", "src/app.ts", {}, B)],
      [200, pre("Edit", "src/app.ts", {}, B)],
    ]);
    expect(s.villagers.filter((v) => v.alert)).toEqual([]);
    expect(s.alerts).toEqual([]);
    expect(s.links.some((l) => l.kind === "conflict")).toBe(false);
  });

  it("clears once the window passes", () => {
    let s = run([
      [0, pre("Edit", "src/app.ts")],
      [30, pre("Edit", "src/app.ts", {}, B)],
    ]);
    s = prune(s, T(100));
    expect(lead(s).alert).toBe("conflict");
    s = prune(s, T(151));
    expect(lead(s).alert).toBeUndefined();
    expect(s.alerts).toEqual([]);
    expect(gateDecision(s, A).hold).toBe(false);
  });

  it("ends when the other session finishes, and its old writes start no new conflict", () => {
    const C = "sessC0000001";
    let s = run([
      [0, pre("Edit", "src/app.ts")],
      [10, pre("Edit", "src/app.ts", {}, B)],
      [20, ev({ event: "SessionEnd" }, B)],
    ]);
    expect(lead(s).alert).toBeUndefined();
    expect(s.alerts).toEqual([]);
    s = prune(s, T(22));
    expect(gateDecision(s, A).hold).toBe(false);
    // A new session writing the file now only meets session A, which is still live.
    s = run([[30, pre("Edit", "src/app.ts", {}, C)]], s);
    expect(lead(s, C).alertWith).toBe(`lead:${A}`);
  });

  it("stays up while another live session still writes the file", () => {
    const C = "sessC0000001";
    const s = run([
      [0, pre("Edit", "src/app.ts")],
      [10, pre("Edit", "src/app.ts", {}, C)],
      [20, pre("Edit", "src/app.ts", {}, B)],
      [30, ev({ event: "SessionEnd" }, B)],
    ]);
    // The lead's latest partner (B) left, but C is still editing the same file.
    expect(lead(s)).toMatchObject({ alert: "conflict", alertWith: `lead:${C}` });
    expect(lead(s, C).alert).toBe("conflict");
  });
});

describe("agent control", () => {
  it("pause holds guarded calls until resume", () => {
    let s = run([[0, ev({ event: "SessionStart" })]]);
    s = control(s, { action: "pause" }, 1).state;
    expect(gateDecision(s, A)).toMatchObject({ hold: true, kind: "paused" });
    s = applyEvent(s, guarded("call1"), T(2), DEFAULT_CONFIG);
    expect(pendingCall(s, A, "call1")).toMatchObject({
      kind: "paused",
      tool: "Edit",
      target: "app.ts",
    });
    expect(lead(s)).toMatchObject({
      status: "waiting",
      activity: "Waiting for approval: Edit app.ts",
    });
    expect(s.alerts.map((a) => a.kind)).toContain("approval");
    expect(s.links).toContainEqual(
      expect.objectContaining({ kind: "question", from: `lead:${A}`, to: "founder" }),
    );

    const r = control(s, { action: "resume" }, 3);
    expect(r.resolved).toEqual([expect.objectContaining({ callId: "call1", decision: "approve" })]);
    expect(pendingCall(r.state, A, "call1")).toBeNull();
    expect(gateDecision(r.state, A).hold).toBe(false);
    expect(lead(r.state)).toMatchObject({ status: "working", activity: "Approved, continuing" });
    expect(r.state.alerts).toEqual([]);
  });

  it("block answers the call and keeps the session held", () => {
    let s = run([[0, ev({ event: "SessionStart" })]]);
    s = control(s, { action: "pause" }, 1).state;
    s = applyEvent(s, guarded("call1"), T(2), DEFAULT_CONFIG);
    const r = control(s, { action: "block" }, 3);
    expect(r.resolved).toEqual([expect.objectContaining({ callId: "call1", decision: "block" })]);
    expect(r.resolved[0].reason).toMatch(/pressed Block/);
    expect(gateDecision(r.state, A)).toMatchObject({ hold: true, kind: "paused" });
  });

  it("approve acknowledges a loop and quiets new holds for a minute", () => {
    let s = run([...failures(0, 3)]);
    s = applyEvent(s, guarded("call1", 60_000, "Bash", undefined), T(4), DEFAULT_CONFIG);
    expect(pendingCall(s, A, "call1")).toMatchObject({ kind: "loop" });
    const r = control(s, { action: "approve" }, 5);
    expect(r.resolved).toEqual([expect.objectContaining({ callId: "call1", decision: "approve" })]);
    s = r.state;
    expect(s.sessions[A].quietUntil).toBe(T(65));
    expect(gateDecision(s, A).hold).toBe(false);

    s = run(failures(10, 3), s);
    expect(lead(s).alert).toBe("loop");
    expect(gateDecision(s, A).hold).toBe(false);

    s = prune(s, T(66));
    s = run(failures(70, 1), s);
    expect(gateDecision(s, A)).toMatchObject({ hold: true, kind: "loop" });
  });

  it("budget caps hold calls and raising the cap releases them", () => {
    let s = run([[0, pre("Edit", "src/app.ts")]]);
    s = control(s, { action: "budget", budgetUsd: 0.5 }, 1).state;
    s = applyEvent(s, usage({ costUsd: 0.6 }), T(2), DEFAULT_CONFIG);
    expect(lead(s).alert).toBe("budget");
    const held = gateDecision(s, A);
    expect(held).toMatchObject({ hold: true, kind: "budget" });
    expect(held.reason).toBe("Budget cap $0.50 reached ($0.60 spent)");
    s = applyEvent(s, guarded("call1"), T(3), DEFAULT_CONFIG);
    expect(pendingCall(s, A, "call1")).toMatchObject({ kind: "budget" });

    const r = control(s, { action: "budget", budgetUsd: 5 }, 4);
    expect(r.resolved).toEqual([
      { callId: "call1", decision: "approve", reason: "Budget cap raised from Agent Village" },
    ]);
    expect(gateDecision(r.state, A).hold).toBe(false);
    expect(lead(r.state).alert).toBeUndefined();
    expect(r.state.sessions[A].budgetUsd).toBe(5);
  });

  it("approving one call while paused leaves the others waiting", () => {
    let s = run([[0, ev({ event: "SessionStart" })]]);
    s = control(s, { action: "pause" }, 1).state;
    s = applyEvent(s, guarded("call1"), T(2), DEFAULT_CONFIG);
    s = applyEvent(s, guarded("call2", 60_000, "Write", "src/b.ts"), T(2), DEFAULT_CONFIG);
    const r = control(s, { action: "approve", callId: "call1" }, 3);
    expect(r.resolved.map((x) => x.callId)).toEqual(["call1"]);
    expect(pendingCall(r.state, A, "call2")).not.toBeNull();
  });

  it("reports unknown sessions instead of creating them", () => {
    const s = createVillage({ nowIso: T(0) });
    const r = applyControl(s, { session: "nobody", action: "pause" }, T(1));
    expect(r.error).toBe("unknown_session");
    expect(r.state).toBe(s);
    expect(r.resolved).toEqual([]);
  });

  it("drops a waiting call when its hook stops waiting", () => {
    let s = run([[0, ev({ event: "SessionStart" })]]);
    s = control(s, { action: "pause" }, 1).state;
    s = applyEvent(s, guarded("call1", 10_000), T(2), DEFAULT_CONFIG);
    s = prune(s, T(11));
    expect(pendingCall(s, A, "call1")).not.toBeNull();
    s = prune(s, T(13));
    expect(pendingCall(s, A, "call1")).toBeNull();
    expect(lead(s).activity).toBe("Approval request expired");
    expect(s.alerts.some((a) => a.kind === "approval")).toBe(false);
  });
});

describe("proxy alerts, owners, and privacy", () => {
  it("usage proxy alerts mark the robot", () => {
    const budget = run([[0, usage(undefined, { alert: "budget", provider: "openai" }, B)]]);
    expect(villager(budget, `agent:openai:${B}`).alert).toBe("budget");
    expect(budget.alerts.map((a) => a.kind)).toEqual(["budget"]);
    const loop = run([[0, usage(undefined, { alert: "loop" })]]);
    expect(lead(loop).alert).toBe("loop");
    expect(gateDecision(loop, A)).toMatchObject({ hold: true, kind: "loop" });
  });

  it("keeps owner labels on the robot", () => {
    const s = run([[0, pre("Edit", "src/app.ts", { owner: { id: "dev-1", name: "Dev One" } })]]);
    expect(lead(s).owner).toEqual({ id: "dev-1", name: "Dev One" });
  });

  it("publicState hides the detectors' bookkeeping", () => {
    const s = run([
      [0, pre("Edit", "src/app.ts")],
      [1, usage({ costUsd: 0.1 })],
    ]);
    expect(s.tracking.writes["src/app.ts"]).toBeDefined();
    const pub = publicState(s);
    expect(pub.tracking).toBeUndefined();
    expect(JSON.stringify(pub)).not.toContain("src/app.ts");
    expect(pub.metrics.costUsd).toBe(0.1);
  });

  it("SessionEnd drops the session's guard state", () => {
    let s = run([[0, pre("Edit", "src/app.ts")], [1, usage({ costUsd: 0.1 })], ...failures(2, 1)]);
    s = applyEvent(s, ev({ event: "SessionEnd" }), T(5), DEFAULT_CONFIG);
    expect(s.sessions[A]).toBeUndefined();
    expect(s.tracking.loops[`lead:${A}`]).toBeUndefined();
    expect(s.tracking.burn[`s:${A}`]).toBeUndefined();
    expect(s.tracking.burn[`v:lead:${A}`]).toBeUndefined();
    expect(s.metrics.costUsd).toBe(0.1);
  });

  it("never mutates the state it is given", () => {
    let s = run([[0, pre("Edit", "src/app.ts")], [1, usage({ costUsd: 0.1 })], ...failures(2, 3)]);
    const before = JSON.stringify(s);
    applyEvent(s, pre("Write", "src/app.ts", {}, B), T(10), DEFAULT_CONFIG);
    applyEvent(s, usage({ costUsd: 1 }), T(10), DEFAULT_CONFIG);
    applyControl(s, { session: A, action: "approve" }, T(10));
    prune(s, T(500));
    expect(JSON.stringify(s)).toBe(before);
  });

  it("handles a state from before guardrails existed", () => {
    const old = createVillage({ nowIso: T(0) });
    delete old.metrics;
    delete old.sessions;
    delete old.alerts;
    delete old.tracking;
    const s = applyEvent(old, usage({ costUsd: 0.2 }), T(1), DEFAULT_CONFIG);
    expect(s.metrics.costUsd).toBe(0.2);
    expect(prune(old, T(2)).alerts).toEqual([]);
  });
});
