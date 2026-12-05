// Reads the configured tasksFile (default plan/TASKS.md), git facts, and recent modified paths.
// Projects without a task table get their progress from Markdown checklists (`- [x]` / `- [ ]`)
// in that file, TASKS.md, TODO.md or README.md instead.
// Read-only; git runs via execFile without a shell.
import { execFile } from "node:child_process";
import { open, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_COMMIT_SIGNATURES, DEFAULT_CONFIG } from "./config.mjs";
import { classifyPath } from "./event-model.mjs";

const TASK_ID_RE = /^(#[0-9]+|[A-Za-z][A-Za-z0-9_.-]*-\d+)$/;
const SEP_CELL_RE = /^:?-{2,}:?$/;
const ACTIVE_EDIT_WINDOW_MS = 20_000;

/** Files searched, in order, for a checklist when the tasks file has no task table. */
export const CHECKLIST_FILES = Object.freeze([
  "TASKS.md",
  "TODO.md",
  "todo.md",
  "README.md",
  "readme.md",
]);
/** Only the start of a big file is read for its checklist. */
const CHECKLIST_MAX_BYTES = 512 * 1024;
/** `- [x] text`, `* [ ] text`, `1. [/] text`: the box's mark and the item's text. */
const CHECK_ITEM_RE = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\[([ xX/~])\]\s+(.*)$/;
const CHECK_STATES = { x: "done", X: "done", " ": "todo", "/": "inProgress", "~": "inProgress" };
const HEADING_RE = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
/** Buildings with their own job (checks, git, the square): unlabelled items go to the others. */
const SPECIAL_BUILDINGS = new Set(["proving_ground", "gatehouse", "town_square"]);

function buildingForTask(taskId, buildings) {
  let best = null;
  for (const b of buildings) {
    for (const prefix of b.taskPrefixes ?? []) {
      if (taskId.startsWith(prefix) && (!best || prefix.length > best.len)) {
        best = { id: b.id, len: prefix.length };
      }
    }
  }
  if (best) return best.id;
  const fallback = buildings.find((b) => b.id === "town_square");
  return fallback ? fallback.id : (buildings[buildings.length - 1]?.id ?? "town_square");
}

function bucket(statusText) {
  const s = statusText.replace(/[*_`]/g, "").trim().toLowerCase();
  if (s.startsWith("done") || s.startsWith("complete") || s.startsWith("closed")) return "done";
  if (s.startsWith("review")) return "review";
  if (/^(in-progress|in progress|claimed|blocked|doing|wip)/.test(s)) return "inProgress";
  if (/^(todo|to do|open|pending|ready)/.test(s)) return "todo";
  return null;
}

function matchesAnyPrefix(idText, buildings) {
  return buildings.some((b) => (b.taskPrefixes ?? []).some((p) => idText.startsWith(p)));
}

export function parseTasks(markdown, config = DEFAULT_CONFIG) {
  const buildings = config?.buildings ?? DEFAULT_CONFIG.buildings;
  const statusColName = (config?.statusColumn ?? DEFAULT_CONFIG.statusColumn).trim().toLowerCase();
  const out = {};
  for (const b of buildings) out[b.id] = { done: 0, review: 0, inProgress: 0, todo: 0 };

  let statusCol = -1;
  let idCol = 0;

  for (const line of String(markdown ?? "").split(/\r?\n/)) {
    if (!line.trim().startsWith("|")) {
      statusCol = -1;
      continue;
    }
    const cells = line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((c) => c.trim());

    if (cells.length === 0) continue;
    if (cells.every((c) => !c || SEP_CELL_RE.test(c))) continue;

    const foundStatus = cells.findIndex((c) => c.toLowerCase() === statusColName);
    const firstLower = cells[0].toLowerCase();
    if (firstLower === "id" || firstLower === "task id" || (foundStatus >= 0 && statusCol < 0)) {
      statusCol = foundStatus;
      const foundId = cells.findIndex((c) => /^(id|task id|key)$/i.test(c));
      idCol = foundId >= 0 ? foundId : 0;
      continue;
    }
    if (statusCol < 0) continue;

    const rawId = (cells[idCol] ?? "").replace(/[*`]/g, "").trim();
    if (!rawId) continue;
    const isTaskId = TASK_ID_RE.test(rawId) || matchesAnyPrefix(rawId, buildings);
    if (!isTaskId) continue;

    const b = bucket(cells[statusCol] ?? "");
    if (b) {
      const target = buildingForTask(rawId, buildings);
      if (out[target]) out[target][b] += 1;
    }
  }
  return out;
}

const emptyCounts = (buildings) =>
  Object.fromEntries(buildings.map((b) => [b.id, { done: 0, review: 0, inProgress: 0, todo: 0 }]));

/** How many tasks `counts` (per building) holds in all. */
export function countTasks(counts) {
  let n = 0;
  for (const t of Object.values(counts ?? {})) {
    n += (t?.done | 0) + (t?.review | 0) + (t?.inProgress | 0) + (t?.todo | 0);
  }
  return n;
}

const plainWords = (text) =>
  String(text ?? "")
    .replace(/[*_`[\]()]/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();

/** The building a Markdown heading names (`## Web App`, `### api`), or null. */
function buildingForHeading(heading, buildings) {
  const words = ` ${plainWords(heading)} `;
  if (!words.trim()) return null;
  let best = null;
  for (const b of buildings) {
    for (const label of [b.name, b.id]) {
      const w = plainWords(label);
      if (w && words.includes(` ${w} `) && (!best || w.length > best.len)) {
        best = { id: b.id, len: w.length };
      }
    }
  }
  return best?.id ?? null;
}

/**
 * Count Markdown checklist items per building, for projects with no task table: `[x]` is done,
 * `[ ]` to do, `[/]` or `[~]` in progress. An item goes to the building whose task prefix starts it
 * (`- [x] API-12 Rate limits`), else to the building the nearest heading above it names
 * (`## Web App`), else to the next work building in turn, so the whole village grows with the list.
 * Fenced code blocks are skipped.
 * @param {string} markdown
 * @param {any} [config]
 * @returns {Record<string, { done: number, review: number, inProgress: number, todo: number }>}
 */
export function parseChecklist(markdown, config = DEFAULT_CONFIG) {
  const buildings = config?.buildings?.length ? config.buildings : DEFAULT_CONFIG.buildings;
  const out = emptyCounts(buildings);
  const work = buildings.filter((b) => !SPECIAL_BUILDINGS.has(b.id));
  const pool = work.length ? work : buildings;
  let fence = "";
  let section = null;
  let turn = 0;
  for (const line of String(markdown ?? "").split(/\r?\n/)) {
    const f = FENCE_RE.exec(line);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = "";
      continue;
    }
    if (fence) continue;
    const h = HEADING_RE.exec(line);
    if (h) {
      section = buildingForHeading(h[1], buildings);
      continue;
    }
    const m = CHECK_ITEM_RE.exec(line);
    if (!m) continue;
    const state = CHECK_STATES[m[1]];
    const first = (m[2].trim().split(/\s+/)[0] ?? "").replace(/[*`:,]/g, "");
    let target;
    if (first && matchesAnyPrefix(first, buildings)) target = buildingForTask(first, buildings);
    else if (section) target = section;
    else {
      target = pool[turn % pool.length].id;
      turn += 1;
    }
    if (out[target]) out[target][state] += 1;
  }
  return out;
}

function sigPatterns(sig) {
  return Array.isArray(sig.patterns) && sig.patterns.length ? sig.patterns : [sig.pattern];
}

/**
 * Parse `git log -20 --format=%h%x09%s` using configured commit signatures (or Co-Authored-By clues).
 */
export function parseGitLog(text, commitSignatures = DEFAULT_COMMIT_SIGNATURES) {
  const sigs = commitSignatures?.length ? commitSignatures : DEFAULT_COMMIT_SIGNATURES;
  const rows = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const i = line.indexOf("\t");
    if (i < 0) continue;
    const subject = line.slice(i + 1).trim();
    const hit = sigs.find((s) => sigPatterns(s).some((p) => subject.includes(p)));
    rows.push({
      hash: line.slice(0, i).trim(),
      subject,
      by: hit ? hit.id : "other",
    });
  }
  return rows;
}

function git(repoRoot, args) {
  return new Promise((resolve) => {
    execFile("git", args, { cwd: repoRoot, timeout: 3000, windowsHide: true }, (err, stdout) =>
      resolve(err ? null : String(stdout)),
    );
  });
}

/** The tasks file's text and its name; the default plan/TASKS.md falls back to TASKS.md. */
async function readTasksText(repoRoot, tasksFile) {
  try {
    return { text: await readFile(path.join(repoRoot, tasksFile), "utf8"), file: tasksFile };
  } catch {
    if (tasksFile === DEFAULT_CONFIG.tasksFile) {
      try {
        return { text: await readFile(path.join(repoRoot, "TASKS.md"), "utf8"), file: "TASKS.md" };
      } catch {
        return { text: "", file: null };
      }
    }
    return { text: "", file: null };
  }
}

/** The first `max` bytes of a file as text, or "" when it cannot be read. */
async function readHead(file, max = CHECKLIST_MAX_BYTES) {
  let fh;
  try {
    fh = await open(file, "r");
    const size = (await fh.stat()).size;
    const buf = Buffer.alloc(Math.min(size, max));
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } catch {
    return "";
  } finally {
    await fh?.close().catch(() => {});
  }
}

/**
 * Task counts from the first Markdown checklist found: in the tasks file (already read), then
 * TASKS.md, TODO.md or README.md. Null when none of them has a checklist item.
 */
async function checklistTasks(repoRoot, tasks, config) {
  const tried = new Set();
  const candidates = [{ file: tasks.file, text: tasks.text }];
  for (const file of CHECKLIST_FILES) candidates.push({ file, text: null });
  for (const c of candidates) {
    if (!c.file || tried.has(c.file)) continue;
    tried.add(c.file);
    const text = c.text ?? (await readHead(path.join(repoRoot, c.file)));
    if (!text || !/\[[ xX/~]\]/.test(text)) continue;
    const counts = parseChecklist(text, config);
    if (countTasks(counts) > 0) return { counts, file: c.file };
  }
  return null;
}

async function detectActiveBuildings(repoRoot, statusOut, buildings) {
  if (!statusOut) return [];
  const now = Date.now();
  const active = new Set();
  const lines = statusOut.split(/\r?\n/).slice(0, 20);
  await Promise.all(
    lines.map(async (line) => {
      if (line.length < 4) return;
      const rawPath = line.slice(3).trim().split(" -> ").pop()?.replace(/^"|"$/g, "");
      if (!rawPath) return;
      try {
        const st = await stat(path.join(repoRoot, rawPath));
        if (now - st.mtimeMs <= ACTIVE_EDIT_WINDOW_MS) {
          active.add(classifyPath(rawPath, buildings));
        }
      } catch {
        /* ignore deleted or inaccessible path */
      }
    }),
  );
  return [...active];
}

/**
 * Scan tasks file, git status/history, and active modified files in `repoRoot`. Task counts come
 * from the tasks file's table; without one, from a Markdown checklist (`taskSource` says which).
 */
export async function scanRepo(repoRoot, config = DEFAULT_CONFIG) {
  const tasksFile = config?.tasksFile ?? DEFAULT_CONFIG.tasksFile;
  const sigs = config?.commitSignatures ?? DEFAULT_COMMIT_SIGNATURES;
  const md = await readTasksText(repoRoot, tasksFile);
  let tasks = parseTasks(md.text, config);
  /** @type {{ kind: "table" | "checklist", file: string } | null} */
  let taskSource = countTasks(tasks) > 0 && md.file ? { kind: "table", file: md.file } : null;
  if (!taskSource) {
    const listed = await checklistTasks(repoRoot, md, config);
    if (listed) {
      tasks = listed.counts;
      taskSource = { kind: "checklist", file: listed.file };
    }
  }

  const [branchOut, countOut, logOut, sigOut, statusOut] = await Promise.all([
    git(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]),
    git(repoRoot, ["rev-list", "--left-right", "--count", "HEAD...@{u}"]),
    git(repoRoot, ["log", "-20", "--format=%h%x09%s"]),
    git(repoRoot, ["log", "-20", "--format=%cI%x09%s"]),
    git(repoRoot, ["status", "--porcelain"]),
  ]);

  const branch = branchOut ? branchOut.trim() || null : null;
  let ahead = 0;
  let behind = 0;
  const cm = countOut ? /^(\d+)\s+(\d+)/.exec(countOut.trim()) : null;
  if (cm) {
    ahead = Number(cm[1]);
    behind = Number(cm[2]);
  }
  const recent = logOut ? parseGitLog(logOut, sigs) : [];
  const sigLines = sigOut ? sigOut.split(/\r?\n/) : [];
  const newestBySignature = {};
  for (const s of sigs) {
    if (!s.villager) continue;
    const match = sigLines.find((l) => sigPatterns(s).some((p) => l.includes(p)));
    newestBySignature[s.id] = match ? match.split("\t")[0] : null;
  }
  const activeBuildings = await detectActiveBuildings(
    repoRoot,
    statusOut,
    config?.buildings ?? DEFAULT_CONFIG.buildings,
  );

  return {
    tasks,
    taskSource,
    branch,
    ahead,
    behind,
    recent,
    newestBySignature,
    newestAntigravityAt: newestBySignature.antigravity ?? null,
    activeBuildings,
  };
}
