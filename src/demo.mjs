// Scripted demo events driven by the active project's config so `avw serve --demo` walks through real areas.
import { DEFAULT_CONFIG } from "./config.mjs";

const S = "demo0000demo";
const A1 = { agentId: "demo-a1", agentType: "ui-builder" };
const A2 = { agentId: "demo-a2", agentType: "backend-worker" };

const file = (event, tool, relPath, who = {}) => ({
  v: 1,
  event,
  session: S,
  tool,
  path: relPath,
  ...who,
});
const bash = (event, category, who = {}) => ({
  v: 1,
  event,
  session: S,
  tool: "Bash",
  bash: { program: "npm", category },
  ...who,
});
const plain = (event, who = {}) => ({ v: 1, event, session: S, ...who });

function sampleFileFor(building, fallbackName) {
  const prefix = building?.paths?.[0];
  if (!prefix) return fallbackName;
  if (!prefix.endsWith("/")) return prefix;
  return `${prefix}${fallbackName}`;
}

/**
 * Build a realistic looping sequence of hook-shaped events tailored to `config`.
 */
export function buildDemoSteps(config = DEFAULT_CONFIG) {
  const buildings = (config?.buildings ?? DEFAULT_CONFIG.buildings).filter(
    (b) => !["proving_ground", "gatehouse", "town_square"].includes(b.id),
  );
  const gates = config?.gates ?? DEFAULT_CONFIG.gates;
  const tasksFile = config?.tasksFile ?? DEFAULT_CONFIG.tasksFile;

  const b0 = buildings[0] ?? config?.buildings?.[0];
  const b1 = buildings[1] ?? b0;
  const b2 = buildings[2] ?? b0;

  const f0 = sampleFileFor(b0, "app.ts");
  const f1 = sampleFileFor(b1, "service.ts");
  const f2 = sampleFileFor(b2, "schema.sql");
  const testFile = f1.replace(/(\.[^.]+)$/, ".test$1");

  const steps = [
    plain("SessionStart"),
    plain("UserPromptSubmit"),
    file("PreToolUse", "Read", tasksFile),
    file("PreToolUse", "Read", f1),
    file("PreToolUse", "Edit", f1),
    plain("SubagentStart", A1),
    plain("SubagentStart", A2),
    file("PreToolUse", "Read", f0, A1),
    file("PreToolUse", "Edit", f0, A1),
    file("PreToolUse", "Write", f2, A2),
  ];

  if (gates.length > 0) {
    steps.push(bash("PreToolUse", gates[0].id));
    steps.push(bash("PostToolUse", gates[0].id));
  }
  const failGate = gates.find((g) => /test/i.test(g.id)) ?? gates[gates.length - 1];
  if (failGate) {
    steps.push(bash("PreToolUse", failGate.id));
    steps.push(bash("PostToolUseFailure", failGate.id));
    steps.push(file("PreToolUse", "Edit", testFile));
    steps.push(bash("PreToolUse", failGate.id));
    steps.push(bash("PostToolUse", failGate.id));
  }
  if (gates.length > 1 && gates[1].id !== failGate?.id) {
    steps.push(bash("PreToolUse", gates[1].id, A2));
    steps.push(bash("PostToolUse", gates[1].id, A2));
  }

  steps.push(
    plain("SubagentStop", A1),
    plain("SubagentStop", A2),
    bash("PreToolUse", "git_commit"),
    bash("PostToolUse", "git_commit"),
    plain("Stop"),
    plain("SessionEnd"),
  );
  return steps;
}

export const DEMO_STEPS = buildDemoSteps(DEFAULT_CONFIG);

/** Feed scripted events to `onEvent` on an interval, looping forever. */
export function startDemo(
  onEvent,
  { intervalMs = 1500, steps, config = DEFAULT_CONFIG, immediate = false } = {},
) {
  const list = steps ?? buildDemoSteps(config);
  let i = 0;
  const emit = () => {
    onEvent({ ...list[i % list.length], ts: new Date().toISOString() });
    i += 1;
  };
  if (immediate && list.length > 0) emit();
  const timer = setInterval(emit, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
