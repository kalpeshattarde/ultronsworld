// Config loader & plain-words validator for agents-village.config.json. Node built-ins only.
import { readFile } from "node:fs/promises";
import path from "node:path";

export const CONFIG_FILENAME = "agents-village.config.json";

export const BUILDING_SHAPES = /** @type {const} */ ([
  "guard_tower",
  "workshop",
  "market_hall",
  "vault",
  "signal_post",
  "engine_house",
  "bridge",
  "archive",
  "proving_ground",
  "gatehouse",
  "town_square",
]);

export const HALL_SHAPES = /** @type {const} */ ([
  "pump_house",
  "lantern_tower",
  "library",
  "dispatch_office",
  "judging_stand",
  "switchyard",
  "watch_post",
  "launch_yard",
]);

const SLUG_RE = /^[a-z0-9][a-z0-9_-]*$/;
const FORBIDDEN_IDS = new Set([
  "constructor",
  "__proto__",
  "prototype",
  "toString",
  "valueOf",
  "hasOwnProperty",
]);

const ALLOWED_KEYS = new Set([
  "$schema",
  "projectName",
  "port",
  "tasksFile",
  "statusColumn",
  "buildings",
  "gates",
  "commitSignatures",
  "squads",
  "coverageDir",
  "messageLog",
  "neighbors",
  "growth",
]);

export const DEFAULT_BUILDINGS = Object.freeze([
  {
    id: "workshop",
    name: "Workshop",
    about: "App & UI",
    paths: ["apps/", "app/", "web/", "frontend/", "ui/"],
    taskPrefixes: ["UI-", "FE-"],
    shape: "workshop",
  },
  {
    id: "engine_house",
    name: "Engine House",
    about: "Core logic & API",
    paths: ["src/", "lib/", "packages/", "server/", "api/"],
    taskPrefixes: ["CORE-", "API-"],
    shape: "engine_house",
  },
  {
    id: "vault",
    name: "Vault",
    about: "Data & migrations",
    paths: ["db/", "database/", "migrations/", "sql/", "prisma/"],
    taskPrefixes: ["DB-", "DATA-"],
    shape: "vault",
  },
  {
    id: "archive",
    name: "Archive",
    about: "Plans & docs",
    paths: ["docs/", "plan/", "README.md"],
    taskPrefixes: ["DOCS-", "PLAN-"],
    shape: "archive",
  },
  {
    id: "gatehouse",
    name: "Gatehouse",
    about: "Git, CI & setup",
    paths: [".github/", ".gitlab/", "scripts/"],
    taskPrefixes: ["OPS-", "CI-", "SETUP-"],
    shape: "gatehouse",
  },
  {
    id: "proving_ground",
    name: "Proving Ground",
    about: "Checks & tests",
    paths: ["test/", "tests/", "__tests__/"],
    taskPrefixes: ["TEST-"],
    shape: "proving_ground",
  },
  {
    id: "town_square",
    name: "Town Square",
    about: "Everything else",
    paths: [],
    taskPrefixes: [],
    shape: "town_square",
  },
]);

export const DEFAULT_GATES = Object.freeze([
  {
    id: "typecheck",
    name: "Typecheck",
    commandPatterns: ["npm run typecheck", "tsc", "pyright", "mypy"],
  },
  {
    id: "lint",
    name: "Lint",
    commandPatterns: [
      "npm run lint",
      "eslint",
      "/\\bprettier\\b.*--check/",
      "npm run format:check",
      "ruff",
      "flake8",
    ],
  },
  {
    id: "tests",
    name: "Tests",
    commandPatterns: [
      "vitest",
      "jest",
      "pytest",
      "npm test",
      "npm run test",
      "cargo test",
      "go test",
    ],
  },
  {
    id: "build",
    name: "Build",
    commandPatterns: ["npm run build", "next build", "vite build", "cargo build", "go build"],
  },
]);

export const DEFAULT_COMMIT_SIGNATURES = Object.freeze([
  { id: "claude-code", name: "Claude Code", pattern: "[claude-code]", villager: false },
  { id: "antigravity", name: "Antigravity", pattern: "[antigravity]", villager: true },
  {
    id: "chatgpt",
    name: "ChatGPT / Codex",
    pattern: "[codex]",
    patterns: ["[codex]", "[chatgpt]"],
    villager: true,
  },
  { id: "gemini", name: "Gemini", pattern: "[gemini]", villager: true },
  { id: "cursor", name: "Cursor", pattern: "[cursor]", villager: true },
  { id: "copilot", name: "Copilot", pattern: "[copilot]", villager: true },
  { id: "aider", name: "Aider", pattern: "[aider]", villager: true },
  {
    id: "local",
    name: "Local LLM",
    pattern: "[local]",
    patterns: ["[local]", "[ollama]"],
    villager: true,
  },
]);

export const DEFAULT_CONFIG = Object.freeze({
  projectName: "Project",
  port: 4319,
  tasksFile: "plan/TASKS.md",
  statusColumn: "Status",
  buildings: DEFAULT_BUILDINGS,
  gates: DEFAULT_GATES,
  commitSignatures: DEFAULT_COMMIT_SIGNATURES,
  squads: [],
  coverageDir: "fleet/coverage",
  messageLog: "fleet/messages.jsonl",
  neighbors: [],
  growth: "auto",
});

const SPECIAL_SYSTEM_DEFAULTS = new Map(
  DEFAULT_BUILDINGS.filter((b) =>
    ["proving_ground", "gatehouse", "town_square"].includes(b.id),
  ).map((b) => [b.id, { ...b, paths: [], taskPrefixes: [] }]),
);

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Compile one gate command pattern into a RegExp.
 * Strings wrapped in /.../ are treated as regexes; plain strings match on word edges where alphanumeric.
 */
export function compileCommandPattern(pattern) {
  const raw = String(pattern ?? "").trim();
  if (!raw) throw new Error("Command pattern cannot be empty.");
  if (raw.startsWith("/") && raw.endsWith("/") && raw.length >= 3) {
    return new RegExp(raw.slice(1, -1), "i");
  }
  if (raw.startsWith("/") && !raw.endsWith("/")) {
    throw new Error(`Pattern "${raw}" starts with "/" without a closing "/".`);
  }
  const escaped = escapeRegex(raw);
  const startBoundary = /^[A-Za-z0-9_]/.test(raw) ? "\\b" : "";
  const endBoundary = /[A-Za-z0-9_]$/.test(raw) ? "\\b" : "";
  return new RegExp(`${startBoundary}${escaped}${endBoundary}`, "i");
}

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function isValidId(id) {
  return typeof id === "string" && SLUG_RE.test(id) && !FORBIDDEN_IDS.has(id) && id.length <= 48;
}

function validateRelativePath(value, fieldName, errors) {
  if (typeof value !== "string" || !value.trim()) {
    errors.push(`${fieldName} must be a non-empty relative path (for example "plan/TASKS.md").`);
    return null;
  }
  const v = value.trim();
  if (v.includes("\\")) {
    errors.push(`${fieldName} must use forward slashes "/" instead of "\\": "${v}".`);
    return null;
  }
  if (
    v.startsWith("/") ||
    v.startsWith("~") ||
    /^[A-Za-z]:/.test(v) ||
    v.split("/").includes("..")
  ) {
    errors.push(
      `${fieldName} must be a path inside the project (no "/", "~", drive letter, or ".."): "${v}".`,
    );
    return null;
  }
  return v.replace(/^\.\//, "");
}

function validateStringArray(value, label, errors) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.push(`${label} must be a list of strings.`);
    return [];
  }
  const out = [];
  for (let i = 0; i < value.length; i += 1) {
    if (typeof value[i] !== "string" || !value[i].trim()) {
      errors.push(`${label}[${i}] must be a non-empty string.`);
    } else {
      out.push(value[i]);
    }
  }
  return out;
}

function pickShapeForIndex(id, index) {
  if (BUILDING_SHAPES.includes(id)) return id;
  const nonSpecial = BUILDING_SHAPES.filter(
    (s) => !["proving_ground", "gatehouse", "town_square"].includes(s),
  );
  return nonSpecial[index % nonSpecial.length];
}

function validateBuildings(raw, errors) {
  if (!Array.isArray(raw) || raw.length === 0) {
    errors.push("buildings must be a non-empty list of { id, name, about, paths, taskPrefixes }.");
    return [...DEFAULT_BUILDINGS];
  }
  const seen = new Set();
  const out = [];
  raw.forEach((b, i) => {
    const label = `buildings[${i}]`;
    if (!isPlainObject(b)) {
      errors.push(`${label} must be an object.`);
      return;
    }
    if (!isValidId(b.id)) {
      errors.push(
        `${label}.id must be lowercase letters, digits, "-" or "_" (and not "${String(b.id ?? "")}").`,
      );
      return;
    }
    if (seen.has(b.id)) {
      errors.push(`Duplicate building id "${b.id}" in buildings.`);
      return;
    }
    seen.add(b.id);
    if (typeof b.name !== "string" || !b.name.trim()) {
      errors.push(`${label}.name ("${b.id}") must be a non-empty string.`);
    }
    if (b.about !== undefined && typeof b.about !== "string") {
      errors.push(`${label}.about ("${b.id}") must be text.`);
    }
    let shape = pickShapeForIndex(b.id, out.length);
    if (b.shape !== undefined) {
      if (typeof b.shape !== "string" || !BUILDING_SHAPES.includes(b.shape)) {
        errors.push(
          `${label}.shape "${String(b.shape)}" is not a known building shape. Valid shapes: ${BUILDING_SHAPES.join(", ")}.`,
        );
      } else {
        shape = b.shape;
      }
    }
    const paths = validateStringArray(b.paths, `${label}.paths`, errors);
    const taskPrefixes = validateStringArray(b.taskPrefixes, `${label}.taskPrefixes`, errors);
    out.push({
      id: b.id,
      name: typeof b.name === "string" && b.name.trim() ? b.name.trim() : b.id,
      about: typeof b.about === "string" ? b.about.trim() : "",
      paths,
      taskPrefixes,
      shape,
    });
  });

  // Ensure special system buildings exist so tests, commits, and unmatched paths always have a home.
  for (const [id, fallback] of SPECIAL_SYSTEM_DEFAULTS) {
    if (!seen.has(id)) {
      out.push({ ...fallback });
    }
  }
  return out;
}

function validateGates(raw, errors) {
  if (!Array.isArray(raw)) {
    errors.push("gates must be a list of { id, name, commandPatterns }.");
    return [...DEFAULT_GATES];
  }
  const seen = new Set();
  const out = [];
  raw.forEach((g, i) => {
    const label = `gates[${i}]`;
    if (!isPlainObject(g)) {
      errors.push(`${label} must be an object.`);
      return;
    }
    if (!isValidId(g.id)) {
      errors.push(`${label}.id must be lowercase letters, digits, "-" or "_".`);
      return;
    }
    if (seen.has(g.id)) {
      errors.push(`Duplicate gate id "${g.id}" in gates.`);
      return;
    }
    seen.add(g.id);
    if (typeof g.name !== "string" || !g.name.trim()) {
      errors.push(`${label}.name ("${g.id}") must be a non-empty string.`);
    }
    const patterns = validateStringArray(g.commandPatterns, `${label}.commandPatterns`, errors);
    if (patterns.length === 0) {
      errors.push(
        `${label}.commandPatterns ("${g.id}") must include at least one command pattern.`,
      );
    }
    for (const pat of patterns) {
      try {
        compileCommandPattern(pat);
      } catch (e) {
        errors.push(
          `${label}.commandPatterns ("${g.id}") has an invalid pattern "${pat}": ${e.message}`,
        );
      }
    }
    out.push({
      id: g.id,
      name: typeof g.name === "string" && g.name.trim() ? g.name.trim() : g.id,
      commandPatterns: patterns,
    });
  });
  return out;
}

function titleFromPattern(pattern) {
  const clean = pattern.replace(/^\[|\]$/g, "").trim();
  if (!clean) return "Tool";
  return clean
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function slugFromPattern(pattern) {
  const slug = pattern
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return isValidId(slug) ? slug : "other-tool";
}

function validateCommitSignatures(raw, errors) {
  if (!Array.isArray(raw)) {
    errors.push(
      'commitSignatures must be a list of strings (e.g. "[antigravity]") or { id, name, pattern }.',
    );
    return [...DEFAULT_COMMIT_SIGNATURES];
  }
  const out = [{ ...DEFAULT_COMMIT_SIGNATURES[0] }];
  const seen = new Set(["claude-code"]);
  raw.forEach((item, i) => {
    const label = `commitSignatures[${i}]`;
    if (typeof item === "string") {
      const pattern = item.trim();
      if (!pattern) {
        errors.push(`${label} cannot be an empty string.`);
        return;
      }
      const id = slugFromPattern(pattern);
      if (id === "claude-code") return;
      if (seen.has(id)) {
        errors.push(`Duplicate commit signature "${pattern}" in commitSignatures.`);
        return;
      }
      seen.add(id);
      out.push({ id, name: titleFromPattern(pattern), pattern, villager: true });
      return;
    }
    if (!isPlainObject(item)) {
      errors.push(`${label} must be a string or an object { pattern, id?, name? }.`);
      return;
    }
    if (typeof item.pattern !== "string" || !item.pattern.trim()) {
      errors.push(`${label}.pattern must be a non-empty string.`);
      return;
    }
    const pattern = item.pattern.trim();
    const id = item.id !== undefined ? item.id : slugFromPattern(pattern);
    if (!isValidId(id)) {
      errors.push(`${label}.id must be lowercase letters, digits, "-" or "_".`);
      return;
    }
    const name =
      typeof item.name === "string" && item.name.trim()
        ? item.name.trim()
        : titleFromPattern(pattern);
    const villager = item.villager !== undefined ? Boolean(item.villager) : id !== "claude-code";
    if (id === "claude-code") {
      out[0] = { id, name, pattern, villager };
      return;
    }
    if (seen.has(id)) {
      errors.push(`Duplicate commit signature id "${id}" in commitSignatures.`);
      return;
    }
    seen.add(id);
    out.push({ id, name, pattern, villager });
  });
  return out;
}

function validateSquads(raw, errors) {
  if (!Array.isArray(raw)) {
    errors.push("squads must be a list of { id, name, focus }.");
    return [];
  }
  const seen = new Set();
  const out = [];
  raw.forEach((s, i) => {
    const label = `squads[${i}]`;
    if (!isPlainObject(s)) {
      errors.push(`${label} must be an object.`);
      return;
    }
    if (!isValidId(s.id)) {
      errors.push(`${label}.id must be lowercase letters, digits, "-" or "_".`);
      return;
    }
    if (seen.has(s.id)) {
      errors.push(`Duplicate squad id "${s.id}" in squads.`);
      return;
    }
    seen.add(s.id);
    if (typeof s.name !== "string" || !s.name.trim()) {
      errors.push(`${label}.name ("${s.id}") must be a non-empty string.`);
    }
    if (s.focus !== undefined && typeof s.focus !== "string") {
      errors.push(`${label}.focus ("${s.id}") must be text.`);
    }
    let shape = HALL_SHAPES[out.length % HALL_SHAPES.length];
    if (s.shape !== undefined) {
      if (typeof s.shape !== "string" || !HALL_SHAPES.includes(s.shape)) {
        errors.push(
          `${label}.shape "${String(s.shape)}" is not a known hall shape. Valid shapes: ${HALL_SHAPES.join(", ")}.`,
        );
      } else {
        shape = s.shape;
      }
    }
    let tone = (out.length % 8) + 1;
    if (s.tone !== undefined) {
      if (!Number.isInteger(s.tone) || s.tone < 1 || s.tone > 8) {
        errors.push(`${label}.tone ("${s.id}") must be a whole number from 1 to 8.`);
      } else {
        tone = s.tone;
      }
    }
    const homes = validateStringArray(s.homes, `${label}.homes`, errors);
    out.push({
      id: s.id,
      name: typeof s.name === "string" && s.name.trim() ? s.name.trim() : s.id,
      focus: typeof s.focus === "string" ? s.focus.trim() : "",
      homes,
      shape,
      tone,
    });
  });
  return out;
}

function validateNeighbors(raw, projectRoot, errors) {
  if (!Array.isArray(raw)) {
    errors.push("neighbors must be a list of folder paths or { path, id?, name? } objects.");
    return [];
  }
  const seen = new Set();
  const out = [];
  raw.forEach((item, i) => {
    const label = `neighbors[${i}]`;
    let rawPath;
    let rawId;
    let rawName;
    if (typeof item === "string") {
      rawPath = item.trim();
    } else if (isPlainObject(item)) {
      rawPath = typeof item.path === "string" ? item.path.trim() : "";
      rawId = item.id;
      rawName = item.name;
    } else {
      errors.push(`${label} must be a folder path string or { path, id?, name? }.`);
      return;
    }
    if (!rawPath) {
      errors.push(`${label}.path must be a non-empty folder path.`);
      return;
    }
    const resolved = path.resolve(projectRoot, rawPath);
    let id;
    if (rawId !== undefined) {
      if (!isValidId(rawId)) {
        errors.push(`${label}.id must be lowercase letters, digits, "-" or "_".`);
        return;
      }
      id = rawId;
    } else {
      id = slugFromPattern(path.basename(resolved) || `neighbor-${i + 1}`);
    }
    if (seen.has(id)) {
      errors.push(`Duplicate neighbor id "${id}" in neighbors.`);
      return;
    }
    seen.add(id);
    if (rawName !== undefined && (typeof rawName !== "string" || !rawName.trim())) {
      errors.push(`${label}.name must be a non-empty string.`);
      return;
    }
    const name =
      typeof rawName === "string" && rawName.trim()
        ? rawName.trim().slice(0, 80)
        : path.basename(resolved) || id;
    out.push({ id, name, path: rawPath, root: resolved });
  });
  return out;
}

function defaultProjectName(projectRoot) {
  const base = path.basename(path.resolve(projectRoot || "."));
  return base || "Project";
}

function applyOverrides(config, overrides = {}) {
  const next = { ...config };
  if (overrides.port !== undefined && overrides.port !== null) {
    const p = Number(overrides.port);
    if (Number.isInteger(p) && p >= 1 && p <= 65535) next.port = p;
  }
  return next;
}

/**
 * Load and validate `agents-village.config.json` from `projectRoot`.
 * Returns sensible generic defaults when the file is missing.
 */
export async function loadConfig(projectRoot = ".", overrides = {}) {
  const root = path.resolve(projectRoot);
  const file = path.join(root, CONFIG_FILENAME);
  const baseDefaults = {
    ...DEFAULT_CONFIG,
    projectName: defaultProjectName(root),
    buildings: DEFAULT_BUILDINGS.map((b) => ({
      ...b,
      paths: [...b.paths],
      taskPrefixes: [...b.taskPrefixes],
    })),
    gates: DEFAULT_GATES.map((g) => ({ ...g, commandPatterns: [...g.commandPatterns] })),
    commitSignatures: DEFAULT_COMMIT_SIGNATURES.map((s) => ({ ...s })),
    squads: [],
    neighbors: [],
  };

  let rawText;
  try {
    rawText = await readFile(file, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") {
      return {
        ok: true,
        found: false,
        file,
        config: applyOverrides(baseDefaults, overrides),
        errors: [],
      };
    }
    return {
      ok: false,
      found: true,
      file,
      config: applyOverrides(baseDefaults, overrides),
      errors: [`Could not read ${CONFIG_FILENAME}: ${err?.message ?? "read error"}.`],
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      ok: false,
      found: true,
      file,
      config: applyOverrides(baseDefaults, overrides),
      errors: [
        `Could not read ${CONFIG_FILENAME}: it is not valid JSON (${err?.message ?? "syntax error"}). Fix the syntax or delete the file to use defaults.`,
      ],
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      found: true,
      file,
      config: applyOverrides(baseDefaults, overrides),
      errors: [`${CONFIG_FILENAME} must contain a JSON object { ... }.`],
    };
  }

  const errors = [];
  for (const key of Object.keys(parsed)) {
    if (!ALLOWED_KEYS.has(key)) {
      errors.push(
        `Unknown option "${key}" in ${CONFIG_FILENAME}. Allowed options: ${[...ALLOWED_KEYS].filter((k) => k !== "$schema").join(", ")}.`,
      );
    }
  }

  const config = { ...baseDefaults };

  if (parsed.projectName !== undefined) {
    if (typeof parsed.projectName !== "string" || !parsed.projectName.trim()) {
      errors.push("projectName must be a non-empty string.");
    } else {
      config.projectName = parsed.projectName.trim().slice(0, 80);
    }
  }

  if (parsed.port !== undefined) {
    if (!Number.isInteger(parsed.port) || parsed.port < 1 || parsed.port > 65535) {
      errors.push("port must be a whole number from 1 to 65535.");
    } else {
      config.port = parsed.port;
    }
  }

  if (parsed.tasksFile !== undefined) {
    const tf = validateRelativePath(parsed.tasksFile, "tasksFile", errors);
    if (tf) config.tasksFile = tf;
  }

  if (parsed.statusColumn !== undefined) {
    if (typeof parsed.statusColumn !== "string" || !parsed.statusColumn.trim()) {
      errors.push('statusColumn must be a non-empty string (default "Status").');
    } else {
      config.statusColumn = parsed.statusColumn.trim();
    }
  }

  if (parsed.buildings !== undefined) {
    config.buildings = validateBuildings(parsed.buildings, errors);
  }

  if (parsed.gates !== undefined) {
    config.gates = validateGates(parsed.gates, errors);
  }

  if (parsed.commitSignatures !== undefined) {
    config.commitSignatures = validateCommitSignatures(parsed.commitSignatures, errors);
  }

  if (parsed.squads !== undefined) {
    config.squads = validateSquads(parsed.squads, errors);
  }

  if (parsed.coverageDir !== undefined) {
    const cd = validateRelativePath(parsed.coverageDir, "coverageDir", errors);
    if (cd) config.coverageDir = cd;
  }

  if (parsed.messageLog !== undefined) {
    const ml = validateRelativePath(parsed.messageLog, "messageLog", errors);
    if (ml) config.messageLog = ml;
  }

  if (parsed.neighbors !== undefined) {
    config.neighbors = validateNeighbors(parsed.neighbors, root, errors);
  }

  if (parsed.growth !== undefined) {
    if (parsed.growth === "auto" || parsed.growth === "off") config.growth = parsed.growth;
    else errors.push('growth must be "auto" (new feature folders become buildings) or "off".');
  }

  return {
    ok: errors.length === 0,
    found: true,
    file,
    config: applyOverrides(config, overrides),
    errors,
  };
}

/** Load config and throw a plain-words Error if `agents-village.config.json` has problems. */
export async function loadConfigOrThrow(projectRoot = ".", overrides = {}) {
  const res = await loadConfig(projectRoot, overrides);
  if (!res.ok) {
    throw new Error(`Invalid ${CONFIG_FILENAME}:\n- ${res.errors.join("\n- ")}`);
  }
  return res.config;
}

/** Best-effort config load for hooks: never throws, falls back to defaults on any error. */
export async function loadConfigSafe(projectRoot = ".") {
  try {
    const res = await loadConfig(projectRoot);
    return res.config;
  } catch {
    return {
      ...DEFAULT_CONFIG,
      projectName: defaultProjectName(projectRoot),
      buildings: DEFAULT_BUILDINGS.map((b) => ({
        ...b,
        paths: [...b.paths],
        taskPrefixes: [...b.taskPrefixes],
      })),
      gates: DEFAULT_GATES.map((g) => ({ ...g, commandPatterns: [...g.commandPatterns] })),
      commitSignatures: DEFAULT_COMMIT_SIGNATURES.map((s) => ({ ...s })),
      squads: [],
      neighbors: [],
    };
  }
}
