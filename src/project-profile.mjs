// Project profile: lets the village grow and adapt with the codebase.
// - Counts source files per building (buildings gain floors + machinery as their area grows).
// - Discovers feature folders (src/payments, apps/web, campaigns, ...) and turns them into new
//   buildings, or small machinery units while they are still tiny.
// - Detects the project's domain (video, email, game, AI, ...) so robots and props adapt.
// Read-only, bounded (depth / file caps) and skips dependency + build folders.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { detectTheme, shapeForFeature, sizeTier } from "../public/project-theme.mjs";
import { classifyPath } from "./event-model.mjs";

export const MAX_FEATURES = 8;
const MIN_FEATURE_FILES = 3;
const MAX_FILES = 8000;
const MAX_DEPTH = 7;

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".parcel-cache",
  "coverage",
  "vendor",
  "target",
  "__pycache__",
  ".venv",
  "venv",
  "env",
  ".idea",
  ".vscode",
  ".claude",
  "tmp",
  "temp",
  "logs",
]);

/** Folders that hold features rather than being features themselves. */
const CONTAINERS = new Set([
  "src",
  "app",
  "apps",
  "packages",
  "lib",
  "libs",
  "components",
  "features",
  "modules",
  "services",
  "pages",
  "routes",
  "api",
  "server",
  "client",
  "web",
  "frontend",
  "backend",
  "functions",
  "supabase",
]);

/** Folder names that are plumbing, never shown as their own feature building. */
const NOT_FEATURES = new Set([
  "utils",
  "util",
  "helpers",
  "types",
  "typings",
  "styles",
  "css",
  "assets",
  "static",
  "public",
  "config",
  "configs",
  "constants",
  "shared",
  "common",
  "test",
  "tests",
  "__tests__",
  "__mocks__",
  "fixtures",
  "docs",
  "examples",
  "scripts",
  "bin",
  "generated",
  "plan",
  "migrations",
  "images",
  "img",
  "fonts",
  "icons",
  ".github",
  ".gitlab",
  "github",
]);

const SOURCE_EXT_RE =
  /\.(m?[jt]sx?|cjs|py|rb|go|rs|java|kt|swift|dart|php|cs|cpp|cc|c|h|hpp|vue|svelte|astro|html|css|scss|sql|prisma|graphql|gql|md|mdx|json|ya?ml|toml|sh|ipynb|lua|ex|exs|scala|r)$/i;

function titleCase(slug) {
  return String(slug)
    .replace(/[-_.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function slugId(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

/**
 * Walk the project tree (bounded). Returns relative POSIX file paths and extension counts.
 * @param {string} root
 */
export async function listProjectFiles(root, { maxFiles = MAX_FILES, maxDepth = MAX_DEPTH } = {}) {
  const files = [];
  const extCounts = {};
  const queue = [{ dir: root, rel: "", depth: 0 }];
  while (queue.length > 0 && files.length < maxFiles) {
    const { dir, rel, depth } = queue.shift();
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (files.length >= maxFiles) break;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || depth + 1 > maxDepth) continue;
        if (e.name.startsWith(".") && e.name !== ".github" && e.name !== ".gitlab") continue;
        queue.push({ dir: path.join(dir, e.name), rel: childRel, depth: depth + 1 });
      } else if (e.isFile()) {
        const ext = path.extname(e.name).toLowerCase();
        if (ext) extCounts[ext] = (extCounts[ext] ?? 0) + 1;
        files.push(childRel);
      }
    }
  }
  return { files, extCounts, truncated: files.length >= maxFiles };
}

/** Feature folder that owns `rel`, e.g. "src/payments/x.ts" -> { key: "src/payments/", name: "payments" }. */
export function featureOf(rel) {
  const parts = String(rel).split("/");
  if (parts.length < 2) return null;
  let i = 0;
  while (i < parts.length - 1 && CONTAINERS.has(parts[i].toLowerCase())) i += 1;
  if (i >= parts.length - 1) return null; // file sits directly inside a container
  const name = parts[i];
  if (NOT_FEATURES.has(name.toLowerCase()) || name.startsWith(".")) return null;
  return { key: `${parts.slice(0, i + 1).join("/")}/`, name };
}

/**
 * Pure: derive per-building file counts, feature buildings, and domain from a file list.
 * @param {{ files: string[], extCounts?: Record<string, number> }} listing
 * @param {object} config  active config (its `buildings` are the user's or defaults)
 * @param {{ text?: string, packages?: string[] }} [extraSignals]
 */
export function buildProfile(listing, config, extraSignals = {}) {
  const baseBuildings = config?.buildings ?? [];
  const sourceFiles = listing.files.filter((f) => SOURCE_EXT_RE.test(f));
  const featureCounts = new Map();
  for (const rel of sourceFiles) {
    const feat = featureOf(rel);
    if (!feat) continue;
    const cur = featureCounts.get(feat.key) ?? { ...feat, files: 0 };
    cur.files += 1;
    featureCounts.set(feat.key, cur);
  }
  const usedIds = new Set(baseBuildings.map((b) => b.id));
  const growth = config?.growth ?? "auto";
  const features = [];
  if (growth !== "off") {
    const ranked = [...featureCounts.values()]
      .filter((f) => f.files >= MIN_FEATURE_FILES)
      // A feature whose folder *is* a configured building path is already represented.
      .filter((f) => !baseBuildings.some((b) => (b.paths ?? []).includes(f.key)))
      .sort((a, b) => b.files - a.files || (a.key < b.key ? -1 : 1))
      .slice(0, MAX_FEATURES);
    for (const f of ranked) {
      let id = `feat_${slugId(f.name) || "area"}`;
      let n = 2;
      while (usedIds.has(id)) id = `feat_${slugId(f.name)}_${n++}`;
      usedIds.add(id);
      features.push({
        id,
        name: titleCase(f.name),
        about: `Feature folder ${f.key} (${f.files} files)`,
        shape: shapeForFeature(f.name, f.files),
        paths: [f.key],
        taskPrefixes: [],
        files: f.files,
        feature: true,
      });
    }
  }
  // Feature buildings are checked first so the most specific folder wins.
  const effective = [...features, ...baseBuildings];
  const byBuilding = {};
  for (const b of effective) byBuilding[b.id] = 0;
  for (const rel of sourceFiles) {
    const id = classifyPath(rel, effective);
    byBuilding[id] = (byBuilding[id] ?? 0) + 1;
  }
  const dirs = [...new Set(listing.files.map((f) => f.split("/")[0]).filter((d) => d))];
  const theme = detectTheme({
    text: extraSignals.text ?? "",
    packages: extraSignals.packages ?? [],
    extCounts: listing.extCounts ?? {},
    dirs: [...dirs, ...features.map((f) => f.name)],
  });
  return {
    totalFiles: sourceFiles.length,
    truncated: Boolean(listing.truncated),
    byBuilding,
    features,
    theme,
  };
}

async function readText(file, max = 12_000) {
  try {
    const text = await readFile(file, "utf8");
    return text.slice(0, max);
  } catch {
    return "";
  }
}

/** Domain signals: package names + descriptions + README opening. */
export async function readSignals(root) {
  const packages = [];
  let text = "";
  const pkgText = await readText(path.join(root, "package.json"), 60_000);
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText);
      text += ` ${pkg.name ?? ""} ${pkg.description ?? ""} ${(pkg.keywords ?? []).join(" ")}`;
      for (const k of ["dependencies", "devDependencies", "peerDependencies"]) {
        packages.push(...Object.keys(pkg[k] ?? {}));
      }
    } catch {
      /* ignore malformed package.json */
    }
  }
  for (const f of ["requirements.txt", "pyproject.toml", "Cargo.toml", "go.mod", "pubspec.yaml"]) {
    const t = await readText(path.join(root, f), 20_000);
    if (!t) continue;
    for (const line of t.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("[")) continue;
      const m = /^"?([A-Za-z0-9_.@/-]{2,})/.exec(trimmed);
      if (m) packages.push(m[1]);
    }
  }
  for (const f of ["README.md", "readme.md", "README"]) {
    const t = await readText(path.join(root, f), 8000);
    if (t) {
      text += ` ${t}`;
      break;
    }
  }
  return { text, packages };
}

/** Walk + read signals + build profile for one project root. */
export async function profileProject(root, config) {
  const [listing, signals] = await Promise.all([listProjectFiles(root), readSignals(root)]);
  return buildProfile(listing, config, signals);
}

/** Config whose building list includes discovered features (used for path classification). */
export function configWithFeatures(baseConfig, profile) {
  if (!profile?.features?.length) return baseConfig;
  const features = profile.features.map(({ files, feature, ...b }) => b);
  return { ...baseConfig, buildings: [...features, ...(baseConfig.buildings ?? [])] };
}

/**
 * Apply a profile to village state: grows file counts, adds/removes feature buildings, sets theme.
 * Pure; returns a new state.
 */
export function applyProfile(prev, profile, nowIso) {
  if (!profile) return prev;
  const state = structuredClone(prev);
  const wanted = new Map(profile.features.map((f) => [f.id, f]));
  const busy = new Set((state.villagers ?? []).map((v) => v.at));
  state.buildings = state.buildings.filter((b) => !b.feature || wanted.has(b.id) || busy.has(b.id));
  const fallback = state.buildings.find((b) => b.id === "town_square");
  const insertAt = fallback ? state.buildings.indexOf(fallback) : state.buildings.length;
  const added = [];
  for (const f of profile.features) {
    const existing = state.buildings.find((b) => b.id === f.id);
    if (existing) {
      existing.files = f.files;
      existing.shape = f.shape;
      existing.about = f.about;
      continue;
    }
    added.push({
      id: f.id,
      name: f.name,
      about: f.about,
      shape: f.shape,
      feature: true,
      files: f.files,
      active: false,
      lastActivityAt: null,
      tasks: { done: 0, review: 0, inProgress: 0, todo: 0 },
    });
  }
  state.buildings.splice(insertAt, 0, ...added);
  for (const b of state.buildings) {
    if (!b.feature) b.files = profile.byBuilding[b.id] ?? 0;
    b.growth = sizeTier(b.files);
  }
  if (added.length > 0 && Array.isArray(state.log)) {
    for (const b of added) {
      state.log.unshift({
        at: nowIso,
        who: "Village",
        text: `New ${b.shape === "machine" ? "machinery" : "building"} raised for ${b.name}`,
      });
    }
    state.log.length = Math.min(state.log.length, 50);
  }
  state.theme = {
    id: profile.theme.id,
    name: profile.theme.name,
    landmark: profile.theme.landmark,
  };
  state.growth = {
    files: profile.totalFiles,
    features: profile.features.length,
    truncated: profile.truncated,
  };
  return state;
}
