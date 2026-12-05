// Shared village contract & generic sample state. Zero project-specific secrets or paths.
import {
  DEFAULT_BUILDINGS,
  DEFAULT_COMMIT_SIGNATURES,
  DEFAULT_CONFIG,
  DEFAULT_GATES,
} from "./config.mjs";

export const STATE_VERSION = 1;
export const BUILDINGS = DEFAULT_BUILDINGS;
export const GATES = DEFAULT_GATES;

/** Generic sample squads used only when previewing offline (?sample=1) or in --demo with no squads configured. */
export const DEFAULT_SAMPLE_SQUADS = Object.freeze([
  {
    id: "core",
    name: "Core Squad",
    focus: "APIs, data models, auth, background jobs",
    shape: "pump_house",
    tone: 1,
  },
  {
    id: "ui",
    name: "UI Squad",
    focus: "Pages, components, responsive layout, accessibility",
    shape: "library",
    tone: 3,
  },
  {
    id: "qa",
    name: "QA Squad",
    focus: "Unit tests, integration checks, lint, CI",
    shape: "judging_stand",
    tone: 5,
  },
  {
    id: "ops",
    name: "Ops Squad",
    focus: "Builds, releases, docs, developer tooling",
    shape: "launch_yard",
    tone: 8,
  },
]);

export const MESSAGE_KINDS = /** @type {const} */ ([
  "handoff",
  "question",
  "answer",
  "blocker",
  "done",
  "note",
]);

export const MESSAGE_LIMITS = Object.freeze({
  idMax: 80,
  subjectMax: 120,
  bodyMax: 2000,
  refsMax: 10,
  refMax: 160,
});

export const COVERAGE_STATUSES = /** @type {const} */ (["built", "partial", "gap", "not_needed"]);

// ------------------------------------------------------------------ guardrails & usage contract

/** Event types accepted on POST /events in addition to the Claude Code hook events. */
export const EXTRA_EVENTS = Object.freeze(["Usage"]);
/** Agent alerts shown in the village (loop and conflict detectors, budget caps). */
export const ALERT_KINDS = Object.freeze(["loop", "conflict", "budget"]);
/** Alerts a usage proxy may raise for a session when it cuts off API spend. */
export const PROXY_ALERTS = Object.freeze(["budget", "loop"]);
/** Actions accepted on POST /control/session. */
export const CONTROL_ACTIONS = Object.freeze(["pause", "resume", "approve", "block", "budget"]);
export const SESSION_RE = /^[A-Za-z0-9]{1,12}$/;
export const CALL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const USAGE_LIMITS = Object.freeze({
  /** Largest token count accepted for one field of one usage report. */
  maxTokens: 50_000_000,
  /** Largest dollar amount accepted for one usage report. */
  maxCostUsd: 10_000,
  /** Largest per-session budget cap accepted from the UI. */
  maxBudgetUsd: 100_000,
  modelMax: 64,
});

/** How long (seconds) a guarded PreToolUse hook may wait for Approve / Block. */
export const GUARD_TIMEOUT = Object.freeze({ min: 10, max: 3600, default: 600 });

const TOKEN_FIELDS = ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"];
const isPlain = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const roundUsd = (n) => Math.round(n * 1e8) / 1e8;

/** Clean a model id down to the characters model names actually use. */
export function cleanModel(value) {
  return typeof value === "string"
    ? value.replace(/[^A-Za-z0-9_.:/@[\]-]/g, "").slice(0, USAGE_LIMITS.modelMax)
    : "";
}

/**
 * Validate a numeric usage report. Token fields and `costUsd` must be finite, non-negative numbers
 * within USAGE_LIMITS (missing token fields count as 0). Returns null when anything is invalid so the
 * whole event is rejected rather than silently miscounted.
 * @param {unknown} raw
 * @returns {null | { model?: string, inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, costUsd?: number }}
 */
export function sanitizeUsage(raw) {
  if (!isPlain(raw)) return null;
  /** @type {Record<string, any>} */
  const out = {};
  const model = cleanModel(raw.model);
  if (model) out.model = model;
  for (const key of TOKEN_FIELDS) {
    const v = raw[key];
    if (v === undefined || v === null) {
      out[key] = 0;
      continue;
    }
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > USAGE_LIMITS.maxTokens) {
      return null;
    }
    out[key] = Math.floor(v);
  }
  if (raw.costUsd !== undefined && raw.costUsd !== null) {
    const c = raw.costUsd;
    if (typeof c !== "number" || !Number.isFinite(c) || c < 0 || c > USAGE_LIMITS.maxCostUsd) {
      return null;
    }
    out.costUsd = roundUsd(c);
  }
  return /** @type {any} */ (out);
}

/**
 * Optional developer label for team mode. Display text only: ids keep letters, digits, ".", "_", "-".
 * @param {unknown} raw
 * @returns {null | { id: string, name: string }}
 */
export function sanitizeOwner(raw) {
  if (!isPlain(raw)) return null;
  const name =
    typeof raw.name === "string"
      ? raw.name
          .replace(/[^A-Za-z0-9 _.'-]/g, "")
          .trim()
          .slice(0, 40)
      : "";
  let id = typeof raw.id === "string" ? raw.id.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64) : "";
  if (!id && name) {
    id = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
  }
  if (!id) return null;
  return { id, name: name || id };
}

/**
 * Pending-approval marker sent by a guarded PreToolUse hook. `waitMs` is how long the hook will keep
 * waiting for a decision, so the village can drop the request once nobody is waiting on it.
 * @param {unknown} raw
 * @returns {null | { callId: string, gatePending: boolean, waitMs?: number }}
 */
export function sanitizeControl(raw) {
  if (!isPlain(raw) || typeof raw.callId !== "string" || !CALL_ID_RE.test(raw.callId)) return null;
  /** @type {{ callId: string, gatePending: boolean, waitMs?: number }} */
  const out = { callId: raw.callId, gatePending: raw.gatePending === true };
  const w = raw.waitMs;
  if (typeof w === "number" && Number.isInteger(w) && w > 0 && w <= GUARD_TIMEOUT.max * 1000) {
    out.waitMs = w;
  }
  return out;
}

/**
 * Validate a POST /control/session body.
 * @param {unknown} raw
 * @returns {{ ok: true, command: { session: string, action: string, budgetUsd?: number | null, callId?: string } } | { ok: false, error: { code: string, message: string } }}
 */
export function sanitizeControlCommand(raw) {
  const fail = (code, message) => ({ ok: /** @type {const} */ (false), error: { code, message } });
  if (!isPlain(raw)) return fail("bad_body", "Send a JSON object.");
  if (typeof raw.session !== "string" || !SESSION_RE.test(raw.session)) {
    return fail("bad_session", '"session" must be the 1-12 letter or digit session id.');
  }
  if (typeof raw.action !== "string" || !CONTROL_ACTIONS.includes(raw.action)) {
    return fail("bad_action", `"action" must be one of: ${CONTROL_ACTIONS.join(", ")}.`);
  }
  /** @type {{ session: string, action: string, budgetUsd?: number | null, callId?: string }} */
  const command = { session: raw.session, action: raw.action };
  if (raw.budgetUsd !== undefined) {
    const b = raw.budgetUsd;
    if (
      b !== null &&
      (typeof b !== "number" || !Number.isFinite(b) || b < 0 || b > USAGE_LIMITS.maxBudgetUsd)
    ) {
      return fail(
        "bad_budget",
        `"budgetUsd" must be null or a dollar amount from 0 to ${USAGE_LIMITS.maxBudgetUsd}.`,
      );
    }
    command.budgetUsd = b === null ? null : roundUsd(b);
  }
  if (raw.action === "budget" && command.budgetUsd === undefined) {
    return fail(
      "bad_budget",
      'The "budget" action needs "budgetUsd" (a number, or null to clear).',
    );
  }
  if (raw.callId !== undefined) {
    if (typeof raw.callId !== "string" || !CALL_ID_RE.test(raw.callId)) {
      return fail("bad_call", '"callId" must be 1-64 letters, digits, "_" or "-".');
    }
    command.callId = raw.callId;
  }
  return { ok: /** @type {const} */ (true), command };
}

/** Build a generic sample VillageState for offline ?sample=1 previews and tests. */
export function buildSampleState(config = DEFAULT_CONFIG) {
  const buildings = config?.buildings?.length ? config.buildings : DEFAULT_BUILDINGS;
  const gates = config?.gates?.length ? config.gates : DEFAULT_GATES;
  const squads = config?.squads?.length ? config.squads : DEFAULT_SAMPLE_SQUADS;
  const sigs = config?.commitSignatures?.length
    ? config.commitSignatures
    : DEFAULT_COMMIT_SIGNATURES;

  const firstId = buildings[0]?.id ?? "town_square";
  const secondId = buildings[1]?.id ?? firstId;
  const thirdId = buildings[2]?.id ?? firstId;
  const fourthId = buildings[3]?.id ?? firstId;
  const gateNames = gates.map((g) => ({ id: g.id, name: g.name }));
  const commitLabels = Object.fromEntries(sigs.map((s) => [s.id, s.name]));

  const gateMap = Object.fromEntries(
    gates.map((g, i) => {
      const status = i === 0 ? "pass" : i === 1 ? "pass" : i === 2 ? "running" : "unknown";
      return [g.id, { status, at: status === "unknown" ? null : "2026-12-02T16:35:00.000Z" }];
    }),
  );

  return {
    version: STATE_VERSION,
    projectName: config?.projectName ?? "Sample Project",
    updatedAt: "2026-12-02T16:40:00.000Z",
    demo: true,
    buildings: buildings.map((b, i) => ({
      id: b.id,
      name: b.name,
      about: b.about,
      shape: b.shape ?? b.id,
      active: i < 3 || b.id === "proving_ground",
      lastActivityAt: i < 5 ? "2026-12-02T16:39:00.000Z" : null,
      tasks: { done: (i * 2 + 1) % 6, review: i % 3, inProgress: i % 2, todo: (i * 3 + 1) % 5 },
      costUsd: i === 1 ? 1.84 : i === 2 ? 0.47 : 0,
      tokens: i === 1 ? 412_000 : i === 2 ? 133_000 : 0,
    })),
    metrics: {
      costUsd: 2.31,
      tokens: 545_000,
      inputTokens: 96_000,
      outputTokens: 41_000,
      cacheReadTokens: 389_000,
      cacheWriteTokens: 19_000,
      calls: 49,
      unpricedCalls: 0,
      costPerMin: 0.73,
      tokensPerMin: 18_400,
    },
    sessions: {},
    alerts: [],
    villagers: [
      {
        id: "lead:1",
        name: "Claude Code",
        role: "lead",
        provider: "claude",
        agentType: null,
        at: secondId,
        activity: "Editing service.ts",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:55.000Z",
        usage: { costUsd: 1.84, tokens: 412_000, calls: 37, model: "claude-opus-5-5" },
        costPerMin: 0.62,
      },
      {
        id: "agent:chatgpt:c1",
        name: "ChatGPT / Codex",
        role: "chatgpt",
        provider: "chatgpt",
        agentType: "api-mechanic",
        at: thirdId,
        activity: "Editing migrations.sql",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:50.000Z",
        usage: { costUsd: 0.47, tokens: 133_000, calls: 12, model: "gpt-5-codex" },
        costPerMin: 0.11,
      },
      {
        id: "agent:local:l1",
        name: "Local LLM",
        role: "local",
        provider: "local",
        agentType: "prompt-engineer",
        at: fourthId,
        activity: "Reviewing guide.md",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:45.000Z",
      },
      {
        id: "sub:a1",
        name: "ui-designer",
        role: "subagent",
        provider: "subagent",
        agentType: "ui-designer",
        at: firstId,
        activity: "Editing dashboard.tsx",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:40.000Z",
      },
      {
        id: "sub:a2",
        name: "qa-tester",
        role: "subagent",
        provider: "subagent",
        agentType: "qa-tester",
        at: "proving_ground",
        activity: "Running tests",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:30.000Z",
      },
      {
        id: "ag:1",
        name: "Antigravity",
        role: "antigravity",
        provider: "antigravity",
        agentType: null,
        at: "gatehouse",
        activity: "Committed: add session validation",
        status: "waiting",
        lastSeenAt: "2026-12-02T16:32:00.000Z",
      },
    ],
    gates: gateMap,
    gateMeta: gateNames,
    commitLabels,
    git: {
      branch: "main",
      ahead: 2,
      behind: 0,
      recent: [
        {
          hash: "a1b2c3d",
          subject: "feat(api): add rate limiter [claude-code]",
          by: "claude-code",
        },
        {
          hash: "e4f5a6b",
          subject: "feat(ui): responsive layout tweaks [antigravity]",
          by: "antigravity",
        },
        { hash: "f9e8d7c", subject: "fix(db): add session index [codex]", by: "chatgpt" },
      ],
    },
    log: [
      { at: "2026-12-02T16:39:55.000Z", who: "Claude Code", text: "Editing src/service.ts" },
      { at: "2026-12-02T16:39:50.000Z", who: "ChatGPT / Codex", text: "Editing db/migrations.sql" },
      { at: "2026-12-02T16:39:40.000Z", who: "ui-designer", text: "Editing app/dashboard.tsx" },
      { at: "2026-12-02T16:39:30.000Z", who: "qa-tester", text: "Running tests" },
    ],
    fleet: {
      squads: squads.map((s, i) => ({
        id: s.id,
        name: s.name,
        focus: s.focus ?? "",
        shape: s.shape ?? "pump_house",
        tone: s.tone ?? (i % 8) + 1,
        members: 6 + (i % 4),
        coverage: { built: 6 + i, partial: 2, gap: 3, not_needed: 1, total: 12 + i },
        active: i % 2 === 0 ? [`fleet-${s.id.replace(/_/g, "-")}-lead`] : [],
      })),
      messages: [
        {
          id: "m-sample-1",
          at: "2026-12-02T16:40:00.000Z",
          from: `fleet-${(squads[2]?.id ?? squads[0].id).replace(/_/g, "-")}-lead`,
          to: squads[0].id,
          kind: "question",
          subject: "Which test fixtures cover auth refresh?",
        },
        {
          id: "m-sample-2",
          at: "2026-12-02T16:38:20.000Z",
          from: `fleet-${squads[0].id.replace(/_/g, "-")}-lead`,
          to: "coordinator",
          kind: "done",
          subject: "Validation helpers finished and verified",
        },
      ],
    },
  };
}

export const SAMPLE_STATE = buildSampleState();

/** Build a generic multi-project neighborhood sample for offline preview. */
export function buildSampleNeighborhood(config = DEFAULT_CONFIG) {
  const base = buildSampleState(config);
  const apiBuildings = DEFAULT_BUILDINGS.map((b, i) => ({
    id: b.id,
    name: b.name,
    about: b.about,
    shape: b.shape ?? b.id,
    active: i === 1 || i === 5,
    lastActivityAt: "2026-12-02T16:39:40.000Z",
    tasks: { done: (i + 2) % 6, review: (i + 1) % 2, inProgress: i % 3, todo: (i * 2 + 1) % 4 },
  }));
  const mlBuildings = DEFAULT_BUILDINGS.map((b, i) => ({
    id: b.id,
    name: b.name,
    about: b.about,
    shape: b.shape ?? b.id,
    active: i === 0 || i === 3,
    lastActivityAt: "2026-12-02T16:39:25.000Z",
    tasks: { done: (i * 3 + 1) % 7, review: i % 2, inProgress: (i + 1) % 2, todo: (i + 2) % 5 },
  }));

  const apiVillage = {
    id: "billing-api",
    key: "sample-api01",
    name: "Billing API",
    ...buildSampleState({ ...DEFAULT_CONFIG, projectName: "Billing API" }),
    buildings: apiBuildings,
    villagers: [
      {
        id: "agent:chatgpt:api1",
        name: "ChatGPT / Codex",
        role: "chatgpt",
        provider: "chatgpt",
        agentType: "backend-mechanic",
        at: "engine_house",
        activity: "Editing ledger.ts",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:52.000Z",
      },
      {
        id: "sub:sec1",
        name: "security-auditor",
        role: "subagent",
        provider: "subagent",
        agentType: "security-auditor",
        at: "vault",
        activity: "Auditing migration 004",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:48.000Z",
      },
    ],
  };

  const mlVillage = {
    id: "ml-pipeline",
    key: "sample-ml002",
    name: "ML Pipeline",
    ...buildSampleState({ ...DEFAULT_CONFIG, projectName: "ML Pipeline" }),
    buildings: mlBuildings,
    villagers: [
      {
        id: "agent:gemini:ml1",
        name: "Gemini",
        role: "gemini",
        provider: "gemini",
        agentType: "ai-engineer",
        at: "engine_house",
        activity: "Tuning embeddings.py",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:50.000Z",
      },
      {
        id: "agent:local:ml2",
        name: "Local LLM",
        role: "local",
        provider: "local",
        agentType: "qa-tester",
        at: "proving_ground",
        activity: "Running pytest",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:44.000Z",
      },
    ],
  };

  return {
    ...base,
    projectId: "web-portal",
    projectName: `${base.projectName} + 2 neighbors`,
    villages: [
      { id: "web-portal", key: "sample-web00", name: base.projectName, ...base },
      apiVillage,
      mlVillage,
    ],
  };
}

export const SAMPLE_NEIGHBORHOOD = buildSampleNeighborhood();

/**
 * Render an ES module string served at `/contract.mjs` for the watched project's config.
 * `extra.staticSnapshot` marks the module `ultronview export` writes next to `state.json`: the page
 * then loads that snapshot instead of looking for a live server (STATIC_SNAPSHOT is false otherwise).
 * @param {any} [config]
 * @param {{ villages?: Array<{ id: string, key: string, name: string }>, staticSnapshot?: boolean }} [extra]
 */
export function serializeContractModule(config = DEFAULT_CONFIG, extra = {}) {
  const sample = buildSampleState(config);
  const sampleNeighborhood = buildSampleNeighborhood(config);
  const villages = Array.isArray(extra.villages) ? extra.villages : [];
  return [
    `export const STATE_VERSION = ${STATE_VERSION};`,
    `export const STATIC_SNAPSHOT = ${extra.staticSnapshot === true};`,
    `export const PROJECT_NAME = ${JSON.stringify(config.projectName)};`,
    `export const BUILDINGS = ${JSON.stringify(config.buildings)};`,
    `export const GATES = ${JSON.stringify(config.gates.map((g) => ({ id: g.id, name: g.name })))};`,
    `export const SQUADS = ${JSON.stringify(config.squads)};`,
    `export const COMMIT_SIGNATURES = ${JSON.stringify(config.commitSignatures)};`,
    `export const VILLAGES = ${JSON.stringify(villages)};`,
    `export const SAMPLE_STATE = ${JSON.stringify(sample)};`,
    `export const SAMPLE_NEIGHBORHOOD = ${JSON.stringify(sampleNeighborhood)};`,
    "",
  ].join("\n");
}
