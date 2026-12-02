// Scripted demo events showcasing multiple AI providers and topic-wise builders walking across the village.
import { DEFAULT_CONFIG } from "./config.mjs";

const S = "demo0000demo";
const S_CODEX = "democodex01";
const S_LOCAL = "demolocal01";
const A1 = { agentId: "demo-a1", agentType: "ui-designer" };
const A2 = { agentId: "demo-a2", agentType: "backend-mechanic" };
const A3 = { agentId: "demo-a3", agentType: "security-auditor" };

const file = (event, tool, relPath, who = {}, session = S) => ({
  v: 1,
  event,
  session,
  tool,
  path: relPath,
  ...who,
});
const bash = (event, category, who = {}, session = S) => ({
  v: 1,
  event,
  session,
  tool: "Bash",
  bash: { program: "npm", category },
  ...who,
});
const plain = (event, who = {}, session = S) => ({ v: 1, event, session, ...who });

function sampleFileFor(building, fallbackName) {
  const prefix = building?.paths?.[0];
  if (!prefix) return fallbackName;
  if (!prefix.endsWith("/")) return prefix;
  return `${prefix}${fallbackName}`;
}

/** Build looping demo steps tailored to `config`. */
export function buildDemoSteps(config = DEFAULT_CONFIG) {
  const buildings = (config?.buildings ?? DEFAULT_CONFIG.buildings).filter(
    (b) => !["proving_ground", "gatehouse", "town_square"].includes(b.id),
  );
  const gates = config?.gates ?? DEFAULT_CONFIG.gates;
  const tasksFile = config?.tasksFile ?? DEFAULT_CONFIG.tasksFile;

  const b0 = buildings[0] ?? config?.buildings?.[0];
  const b1 = buildings[1] ?? b0;
  const b2 = buildings[2] ?? b0;
  const b3 = buildings[3] ?? b0;

  const f0 = sampleFileFor(b0, "app.ts");
  const f1 = sampleFileFor(b1, "service.ts");
  const f2 = sampleFileFor(b2, "schema.sql");
  const f3 = sampleFileFor(b3, "guide.md");
  const testFile = f1.replace(/(\.[^.]+)$/, ".test$1");

  const steps = [
    plain("SessionStart"),
    plain("UserPromptSubmit"),
    file("PreToolUse", "Read", tasksFile),
    plain("SessionStart", { provider: "chatgpt" }, S_CODEX),
    file("PreToolUse", "Edit", f2, { provider: "chatgpt" }, S_CODEX),
    plain("SessionStart", { provider: "local" }, S_LOCAL),
    file("PreToolUse", "Read", f3, { provider: "local" }, S_LOCAL),
    file("PreToolUse", "Edit", f1),
    plain("SubagentStart", A1),
    plain("SubagentStart", A2),
    plain("SubagentStart", A3),
    file("PreToolUse", "Edit", f0, A1),
    file("PreToolUse", "Write", f2, A2),
    file("PreToolUse", "Read", f0, A3),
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
    plain("SubagentStop", A3),
    bash("PreToolUse", "git_commit"),
    bash("PostToolUse", "git_commit"),
    plain("Stop", {}, S_CODEX),
    plain("SessionEnd", {}, S_LOCAL),
    plain("Stop"),
    plain("SessionEnd"),
    plain("SessionEnd", {}, S_CODEX),
  );
  return steps;
}

export const DEMO_STEPS = buildDemoSteps(DEFAULT_CONFIG);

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
