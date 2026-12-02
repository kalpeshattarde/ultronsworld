// Generic fallback squads used only when previewing offline (?sample=1) without a running server.
export const FLEET_SQUADS = Object.freeze([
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
