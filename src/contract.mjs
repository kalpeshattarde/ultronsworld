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
      active: i < 2 || b.id === "proving_ground",
      lastActivityAt: i < 4 ? "2026-12-02T16:39:00.000Z" : null,
      tasks: { done: (i * 2 + 1) % 6, review: i % 3, inProgress: i % 2, todo: (i * 3 + 1) % 5 },
    })),
    villagers: [
      {
        id: "lead:1",
        name: "Claude Code",
        role: "lead",
        agentType: null,
        at: secondId,
        activity: "Editing service.ts",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:50.000Z",
      },
      {
        id: "sub:a1",
        name: "ui-builder",
        role: "subagent",
        agentType: "ui-builder",
        at: firstId,
        activity: "Editing dashboard.tsx",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:40.000Z",
      },
      {
        id: "sub:a2",
        name: "test-runner",
        role: "subagent",
        agentType: "test-runner",
        at: "proving_ground",
        activity: "Running tests",
        status: "working",
        lastSeenAt: "2026-12-02T16:39:30.000Z",
      },
      {
        id: "ag:1",
        name: "Antigravity",
        role: "antigravity",
        agentType: null,
        at: "gatehouse",
        activity: "Committed: add session validation",
        status: "idle",
        lastSeenAt: "2026-12-02T15:10:00.000Z",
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
        { hash: "c7d8e9f", subject: "docs: update setup guide", by: "other" },
      ],
    },
    log: [
      { at: "2026-12-02T16:39:50.000Z", who: "Claude Code", text: "Editing src/service.ts" },
      { at: "2026-12-02T16:39:40.000Z", who: "ui-builder", text: "Editing app/dashboard.tsx" },
      { at: "2026-12-02T16:39:30.000Z", who: "test-runner", text: "Running tests" },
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

/** Render an ES module string served at `/contract.mjs` for the watched project's config. */
export function serializeContractModule(config = DEFAULT_CONFIG) {
  const sample = buildSampleState(config);
  return [
    `export const STATE_VERSION = ${STATE_VERSION};`,
    `export const PROJECT_NAME = ${JSON.stringify(config.projectName)};`,
    `export const BUILDINGS = ${JSON.stringify(config.buildings)};`,
    `export const GATES = ${JSON.stringify(config.gates.map((g) => ({ id: g.id, name: g.name })))};`,
    `export const SQUADS = ${JSON.stringify(config.squads)};`,
    `export const COMMIT_SIGNATURES = ${JSON.stringify(config.commitSignatures)};`,
    `export const SAMPLE_STATE = ${JSON.stringify(sample)};`,
    "",
  ].join("\n");
}
