// The scripted demo (`avw demo`, `avw serve --demo`): a 20-second loop built to show the control
// plane at a glance, and to record as a short video.
//
//   0-6 s    Claude Code, two of its subagents and Codex start work. Codex and a subagent edit the
//            same file: a crimson conflict beam joins them and the alert banner names the file.
//   6-7 s    Codex finishes, so the conflict ends and the beam goes out.
//   7-13 s   Claude Code retries a failing test. Each retry burns more: its heat ring turns amber as
//            $/min passes the high-burn line, then flashes crimson when the third failure flags a loop.
//   14-19 s  The circuit breaker holds its next tool call until you press Approve or Block.
//   19-20 s  Everyone leaves and the loop starts again.
import { DEFAULT_CONFIG } from "./config.mjs";

/** One demo loop, in milliseconds. */
export const DEMO_CYCLE_MS = 20_000;

const S = "demo0000demo";
const S_CODEX = "democodex01";
const A1 = { agentId: "demo-a1", agentType: "ui-designer" };
const A2 = { agentId: "demo-a2", agentType: "backend-mechanic" };
const CODEX = { provider: "chatgpt" };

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
/** Token usage as the usage proxy or a `--read-usage` hook reports it (numbers and model only). */
const usage = (model, costUsd, tokens, who = {}, session = S) => ({
  v: 1,
  event: "Usage",
  session,
  usage: {
    model,
    inputTokens: tokens[0],
    outputTokens: tokens[1],
    cacheReadTokens: tokens[2],
    cacheWriteTokens: tokens[3],
    costUsd,
  },
  ...who,
});

function sampleFileFor(building, fallbackName) {
  const prefix = building?.paths?.[0];
  if (!prefix) return fallbackName;
  if (!prefix.endsWith("/")) return prefix;
  return `${prefix}${fallbackName}`;
}

/**
 * The timed demo loop for `config`: `steps` are `{ at, ev }` with `at` in ms from the loop start.
 * @returns {{ cycleMs: number, steps: Array<{ at: number, ev: object }> }}
 */
export function buildDemoScript(config = DEFAULT_CONFIG) {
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
  const testFile = /\.[^./]+$/.test(f1) ? f1.replace(/(\.[^./]+)$/, ".test$1") : `${f1}.test.ts`;
  const failGate = gates.find((g) => /test/i.test(g.id)) ?? gates[gates.length - 1];
  const passGate = gates.find((g) => g.id !== failGate?.id);

  const steps = [];
  const at = (ms, ev) => steps.push({ at: ms, ev });
  // A test run that fails: through the failing gate when there is one, else as a failed edit.
  const failingRun = (ms) => {
    if (failGate) {
      at(ms, bash("PreToolUse", failGate.id));
      at(ms + 600, bash("PostToolUseFailure", failGate.id));
    } else {
      at(ms, file("PreToolUse", "Edit", testFile));
      at(ms + 600, file("PostToolUseFailure", "Edit", testFile));
    }
  };

  // 1. Start-up and the edit conflict.
  at(0, plain("SessionStart"));
  at(200, plain("SessionStart", CODEX, S_CODEX));
  at(400, plain("UserPromptSubmit"));
  at(600, usage("claude-opus-5-5", 0.04, [1200, 400, 24_000, 2500]));
  at(800, file("PreToolUse", "Read", tasksFile));
  at(1200, plain("SubagentStart", A1));
  at(1500, plain("SubagentStart", A2));
  at(1900, file("PreToolUse", "Edit", f2, CODEX, S_CODEX));
  at(2300, usage("gpt-5-codex", 0.06, [6000, 900, 12_000, 0], CODEX, S_CODEX));
  at(2500, file("PreToolUse", "Edit", f0, A1));
  at(2900, usage("claude-sonnet-5-5", 0.03, [2500, 700, 9000, 1500], A1));
  // Codex edited this file a moment ago: the conflict detector joins the two robots.
  at(3300, file("PreToolUse", "Write", f2, A2));
  at(3700, usage("claude-sonnet-5-5", 0.03, [2200, 900, 11_000, 1200], A2));
  if (passGate) {
    at(4400, bash("PreToolUse", passGate.id, CODEX, S_CODEX));
    at(5000, bash("PostToolUse", passGate.id, CODEX, S_CODEX));
  }
  // 2. Codex finishes, so the conflict is over.
  at(6000, plain("SessionEnd", CODEX, S_CODEX));
  at(6300, plain("SubagentStop", A1));
  at(6600, plain("SubagentStop", A2));

  // 3. The retry loop: every failure costs more, until the third one flags the loop.
  failingRun(7000);
  at(7800, usage("claude-opus-5-5", 0.12, [3000, 1500, 60_000, 4000]));
  at(8400, file("PreToolUse", "Edit", testFile));
  at(9000, usage("claude-opus-5-5", 0.18, [4000, 2200, 90_000, 6000]));
  failingRun(9600);
  at(10_400, usage("claude-opus-5-5", 0.28, [6000, 3500, 140_000, 9000]));
  at(11_000, file("PreToolUse", "Edit", testFile));
  at(11_600, usage("claude-opus-5-5", 0.35, [7000, 4400, 175_000, 11_000]));
  failingRun(12_200);
  at(13_000, usage("claude-opus-5-5", 0.55, [11_000, 6900, 275_000, 17_000]));
  at(13_800, usage("claude-opus-5-5", 0.8, [16_000, 10_000, 400_000, 25_000]));

  // 4. The circuit breaker: the next call waits for Approve or Block.
  const held = failGate ? bash("PreToolUse", failGate.id) : file("PreToolUse", "Edit", testFile);
  at(14_600, { ...held, control: { callId: "demohold", gatePending: true, waitMs: 8000 } });

  // 5. Reset for the next loop.
  at(19_400, plain("SessionEnd"));
  return { cycleMs: DEMO_CYCLE_MS, steps };
}

/** The demo events in order, without timing. */
export function buildDemoSteps(config = DEFAULT_CONFIG) {
  return buildDemoScript(config).steps.map((s) => s.ev);
}

export const DEMO_STEPS = buildDemoSteps(DEFAULT_CONFIG);

/**
 * Play the demo loop into `onEvent` until the returned stop function is called. With no
 * `offsetMs`, the first loop's opening events are sent at once.
 */
export function startDemo(onEvent, { config = DEFAULT_CONFIG, script, offsetMs = 0 } = {}) {
  const { steps, cycleMs } = script ?? buildDemoScript(config);
  const timers = new Set();
  let stopped = false;
  const emit = (ev) => {
    if (!stopped) onEvent({ ...ev, ts: new Date().toISOString() });
  };
  const later = (fn, ms) => {
    const t = setTimeout(() => {
      timers.delete(t);
      if (!stopped) fn();
    }, ms);
    t.unref?.();
    timers.add(t);
  };
  const runCycle = () => {
    for (const { at, ev } of steps) {
      if (at <= 0) emit(ev);
      else later(() => emit(ev), at);
    }
    later(runCycle, cycleMs);
  };
  if (offsetMs > 0) later(runCycle, offsetMs);
  else runCycle();
  return () => {
    stopped = true;
    for (const t of timers) clearTimeout(t);
    timers.clear();
  };
}
